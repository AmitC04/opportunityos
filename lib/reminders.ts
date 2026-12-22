import { db } from './db';
import {
  addDaysIso,
  computeNextReminderDate,
  dayDelta,
  isEligibleForReminders,
  reminderCadenceDays,
  todayInIST,
} from './dedupe';
import { sendNotice, type StoredPushSubscription } from './notify';
import type { Opportunity } from './types';

export type ReminderRunResult = {
  checked: number;
  due: number;
  sent: number;
  skippedDuplicates: number;
  recalculated: number;
  errors: string[];
};

const DATE_SPECS: Array<{
  field: 'application_deadline' | 'exam_date' | 'application_open_date' | 'result_date';
  label: string;
}> = [
  { field: 'application_deadline', label: 'Application Deadline' },
  { field: 'exam_date', label: 'Examination Date' },
  { field: 'application_open_date', label: 'Applications Open' },
  { field: 'result_date', label: 'Result Date' },
];

function istDateFromIso(timestamp: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(timestamp));
}

export function formatUrgencyHeading(label: string, title: string, daysLeft: number): string {
  if (daysLeft === 0) return `TODAY (Morning Reminder): ${title} — ${label}`;
  if (daysLeft === 1) return `URGENT (1 day left): ${title} — ${label}`;
  return `${daysLeft} days left: ${title} — ${label}`;
}

async function runPool<T>(items: T[], concurrency: number, worker: (item: T) => Promise<void>) {
  let idx = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (idx < items.length) {
        const current = idx++;
        await worker(items[current]);
      }
    })
  );
}

export async function runReminders(): Promise<ReminderRunResult> {
  const client = db();
  const today = todayInIST();
  const nowIso = new Date().toISOString();

  // Preload active opportunities, push subscriptions, and today's already-sent dedupe keys in parallel
  const [oppRes, subRes, logRes] = await Promise.all([
    client
      .from('opportunities')
      .select(
        'id, title, organization, source_url, official_application_url, verification_status, user_status, archived, application_open_date, application_deadline, exam_date, result_date, next_reminder_date, last_reminded_at, reminder_state, date_status'
      )
      .eq('archived', false),
    client.from('push_subscriptions').select('endpoint, subscription'),
    client
      .from('notification_logs')
      .select('dedupe_key')
      .eq('status', 'sent')
      .gte('sent_at', new Date(Date.now() - 36 * 3600 * 1000).toISOString()),
  ]);

  if (oppRes.error) throw oppRes.error;
  if (subRes.error) throw subRes.error;
  if (logRes.error) throw logRes.error;

  const opportunities = (oppRes.data || []) as unknown as Opportunity[];
  const preloadedSubs = (subRes.data || []) as StoredPushSubscription[];
  const sentDedupeKeys = new Set(
    (logRes.data || []).map((r) => String(r.dedupe_key || '')).filter(Boolean)
  );

  const result: ReminderRunResult = {
    checked: opportunities.length,
    due: 0,
    sent: 0,
    skippedDuplicates: 0,
    recalculated: 0,
    errors: [],
  };

  await runPool(opportunities, 6, async (opp) => {
    const state: Record<string, string> = { ...(opp.reminder_state || {}) };
    let stateMutated = false;

    if (isEligibleForReminders(opp)) {
      for (const spec of DATE_SPECS) {
        if (
          (spec.field === 'application_deadline' || spec.field === 'application_open_date') &&
          (opp.user_status === 'applied' || opp.verification_status === 'closed')
        ) {
          continue;
        }

        const eventDate = opp[spec.field];
        if (!eventDate) continue;

        const daysLeft = dayDelta(eventDate, today);
        if (daysLeft < 0) continue;

        const stateKey = `${spec.field}:${eventDate}`;
        const urgentKey = `${stateKey}:d${daysLeft}`;
        let isDueToday = false;

        if (daysLeft <= 1) {
          isDueToday = !state[urgentKey];
        } else if (!state[stateKey]) {
          isDueToday = true;
        } else {
          const lastSentDay = istDateFromIso(state[stateKey]);
          const dueDay = addDaysIso(lastSentDay, reminderCadenceDays(daysLeft));
          isDueToday = dueDay <= today;
        }

        if (!isDueToday) continue;
        result.due++;

        const title = formatUrgencyHeading(spec.label, opp.title, daysLeft);
        const bodyParts = [
          opp.organization ? `Organisation: ${opp.organization}` : null,
          `${spec.label}: ${eventDate} (${opp.date_status})`,
          `Status: ${opp.verification_status.replace(/_/g, ' ')}`,
          opp.official_application_url || opp.source_url
            ? `Official link: ${opp.official_application_url || opp.source_url}`
            : null,
        ].filter(Boolean);

        const dedupeKey = `reminder:${opp.id}:${spec.field}:${eventDate}:${today}`;
        const deliveries = await sendNotice(
          {
            title,
            body: bodyParts.join('\n'),
            url: `/opportunities/${opp.id}`,
            tag: `opp-${opp.id}-${spec.field}`,
          },
          {
            notificationType: 'reminder',
            dedupeKey,
            opportunityId: opp.id,
            preloadedSubs,
            sentDedupeKeys,
          }
        );

        const anySent = deliveries.some((d) => d.ok && !d.skipped);
        const allSkipped = deliveries.length > 0 && deliveries.every((d) => d.skipped);

        if (anySent) {
          result.sent++;
          state[stateKey] = nowIso;
          if (daysLeft <= 1) state[urgentKey] = nowIso;
          stateMutated = true;
        } else if (allSkipped) {
          result.skippedDuplicates++;
          state[stateKey] = state[stateKey] || nowIso;
          if (daysLeft <= 1) state[urgentKey] = state[urgentKey] || nowIso;
          stateMutated = true;
        } else if (deliveries.length > 0) {
          result.errors.push(
            `${opp.title} (${spec.field}): ${deliveries.map((d) => `${d.channel}=${d.detail || 'failed'}`).join(', ')}`
          );
        }
      }
    }

    const updatedNextReminder = computeNextReminderDate(
      {
        archived: opp.archived,
        verification_status: opp.verification_status,
        user_status: opp.user_status,
        application_open_date: opp.application_open_date,
        application_deadline: opp.application_deadline,
        exam_date: opp.exam_date,
        result_date: opp.result_date,
        reminder_state: state,
      },
      today
    );

    if (stateMutated || updatedNextReminder !== (opp.next_reminder_date || null)) {
      const updatePayload: Record<string, unknown> = {
        next_reminder_date: updatedNextReminder,
      };
      if (stateMutated) {
        updatePayload.reminder_state = state;
        updatePayload.last_reminded_at = nowIso;
      }
      const { error: updErr } = await client.from('opportunities').update(updatePayload).eq('id', opp.id);
      if (updErr) {
        result.errors.push(`DB state update (${opp.title}): ${updErr.message}`);
      } else {
        result.recalculated++;
      }
    }
  });

  return result;
}
