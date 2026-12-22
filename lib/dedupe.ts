import type { Opportunity } from './types';

export function slugifyPart(input: string | null | undefined): string {
  return (input || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Build a stable deduplication key from organization, opportunity name, and relevant cycle year.
 */
export function buildDedupeKey(
  organization: string | null | undefined,
  title: string,
  cycleYear?: string | null
): string {
  const orgSlug = slugifyPart(organization) || 'general';
  const titleSlug = slugifyPart(title);
  const yearFromTitle = title.match(/\b(202[5-9](?:[-–]\d{2,4})?)\b/)?.[1]?.replace('–', '-') || '';
  const yearSlug = slugifyPart(cycleYear || yearFromTitle || '2027');
  const cleanTitle = yearSlug && titleSlug.endsWith(`-${yearSlug}`)
    ? titleSlug.slice(0, -(yearSlug.length + 1))
    : titleSlug;
  return `${orgSlug}::${cleanTitle || titleSlug}::${yearSlug}`;
}

/**
 * Strip tracking query parameters (such as utm_source=chatgpt.com) from URLs.
 */
export function cleanTrackingUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content']) {
      parsed.searchParams.delete(key);
    }
    return parsed.toString();
  } catch {
    return rawUrl.trim();
  }
}

export function todayInIST(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function dayDelta(isoDate: string, referenceIsoDate: string): number {
  return Math.round(
    (Date.parse(`${isoDate}T00:00:00Z`) - Date.parse(`${referenceIsoDate}T00:00:00Z`)) / 86400000
  );
}

export function addDaysIso(isoDate: string, days: number): string {
  const ms = Date.parse(`${isoDate}T00:00:00Z`) + days * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Intelligent reminder interval in days:
 * - > 30 days away: every 3 days
 * - 8–30 days away: every 2 days
 * - 2–7 days away: daily (1 day)
 * - 1 day away: urgent (today/tomorrow)
 * - 0 days away: morning reminder on event date
 */
export function reminderCadenceDays(daysUntilEvent: number): number {
  if (daysUntilEvent > 30) return 3;
  if (daysUntilEvent >= 8) return 2;
  return 1;
}

export function isEligibleForReminders(opp: Pick<Opportunity, 'archived' | 'verification_status' | 'user_status'>): boolean {
  if (opp.archived) return false;
  if (opp.user_status === 'not_interested' || opp.user_status === 'completed') return false;
  return true;
}

export function computeNextReminderDate(
  opp: Pick<
    Opportunity,
    | 'archived'
    | 'verification_status'
    | 'user_status'
    | 'application_open_date'
    | 'application_deadline'
    | 'exam_date'
    | 'result_date'
    | 'reminder_state'
  >,
  today = todayInIST()
): string | null {
  if (!isEligibleForReminders(opp)) return null;

  const state = opp.reminder_state || {};
  const specs: Array<{ field: 'application_deadline' | 'exam_date' | 'application_open_date' | 'result_date' }> = [
    { field: 'application_deadline' },
    { field: 'exam_date' },
    { field: 'application_open_date' },
    { field: 'result_date' },
  ];

  let earliest: string | null = null;

  for (const spec of specs) {
    // Stop application deadline/opening reminders once closed or already applied; keep exam/result reminders active.
    if (
      (spec.field === 'application_deadline' || spec.field === 'application_open_date') &&
      (opp.user_status === 'applied' || opp.verification_status === 'closed')
    ) {
      continue;
    }

    const eventDate = opp[spec.field];
    if (!eventDate) continue;

    const days = dayDelta(eventDate, today);
    if (days < 0) continue;

    const key = `${spec.field}:${eventDate}`;
    const lastSentIso = state[key];
    let candidateDate = today;

    if (days <= 1) {
      const urgentKey = `${key}:d${days}`;
      if (!state[urgentKey]) {
        candidateDate = today;
      } else if (days === 1) {
        candidateDate = eventDate;
      } else {
        continue;
      }
    } else if (lastSentIso) {
      const lastDate = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date(lastSentIso));
      const nextFromLast = addDaysIso(lastDate, reminderCadenceDays(days));
      candidateDate = nextFromLast <= today ? today : nextFromLast;
      if (candidateDate > eventDate) candidateDate = eventDate;
    }

    if (!earliest || candidateDate < earliest) {
      earliest = candidateDate;
    }
  }

  return earliest;
}

export function nextActionableDate(
  opp: Pick<
    Opportunity,
    'application_deadline' | 'exam_date' | 'application_open_date' | 'programme_start_date' | 'result_date'
  >,
  today = todayInIST()
): { field: string; label: string; date: string } | null {
  const candidates = [
    { field: 'application_deadline', label: 'Apply by', date: opp.application_deadline },
    { field: 'exam_date', label: 'Exam', date: opp.exam_date },
    { field: 'application_open_date', label: 'Opens', date: opp.application_open_date },
    { field: 'programme_start_date', label: 'Starts', date: opp.programme_start_date },
    { field: 'result_date', label: 'Result', date: opp.result_date },
  ].filter((c): c is { field: string; label: string; date: string } => Boolean(c.date) && c.date! >= today);

  candidates.sort((a, b) => a.date.localeCompare(b.date));
  return candidates[0] || null;
}
