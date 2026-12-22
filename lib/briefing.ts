import { db } from './db';
import { dayDelta, nextActionableDate, todayInIST } from './dedupe';
import { sendNotice, type ChannelResult } from './notify';
import type {
  BriefingOpportunityRef,
  DailyBriefingReport,
  DateChangeRecord,
  Opportunity,
  ScanRun,
} from './types';

export const BRIEFING_ZERO_NEW_MESSAGE =
  'No new eligible opportunities discovered in the last 24 hours. Your existing deadlines and upcoming examinations are still being monitored.';

export const DAILY_BRIEFING_NOTIFICATION_TITLE =
  'Good Morning! Your OpportunityOS daily report is ready.';

export type PersistedBriefingRow = {
  id: string;
  briefing_date: string;
  generated_at: string;
  scan_run_id: string | null;
  report: DailyBriefingReport;
  notification_sent_at: string | null;
};

function toBriefingRef(opp: Opportunity, daysLeft?: number): BriefingOpportunityRef {
  return {
    id: opp.id,
    title: opp.title,
    organization: opp.organization,
    category: opp.category,
    subcategory: opp.subcategory,
    application_open_date: opp.application_open_date,
    application_deadline: opp.application_deadline,
    exam_date: opp.exam_date,
    official_application_url: opp.official_application_url,
    source_url: opp.source_url,
    branch_eligibility: opp.branch_eligibility,
    graduation_year_eligibility: opp.graduation_year_eligibility,
    verification_status: opp.verification_status,
    user_status: opp.user_status,
    compensation: opp.compensation,
    location_mode: opp.location_mode,
    date_notes: opp.date_notes,
    days_left: daysLeft,
  };
}

export function buildBriefingReportFromData(params: {
  opportunities: Opportunity[];
  latestScan: ScanRun | null;
  recentChanges: DateChangeRecord[];
  now?: Date;
}): DailyBriefingReport {
  const now = params.now || new Date();
  const today = todayInIST(now);
  const cutoff24hMs = now.getTime() - 24 * 60 * 60 * 1000;

  const active = params.opportunities.filter(
    (o) => !o.archived && o.user_status !== 'not_interested' && o.user_status !== 'completed'
  );

  // A. New opportunities discovered in the last 24 hours (exclude seeded research-chat imports & initial import runs)
  const isInitialSeedImport = params.latestScan?.trigger_type === 'import';
  const newlyDiscoveredItems = active
    .filter((o) => {
      if (!o.discovered_at || o.source_research_link || isInitialSeedImport) return false;
      const ms = Date.parse(o.discovered_at);
      return !Number.isNaN(ms) && ms >= cutoff24hMs;
    })
    .map((o) => {
      const next = nextActionableDate(o, today);
      return toBriefingRef(o, next ? dayDelta(next.date, today) : undefined);
    });

  // B. Deadline alerts
  const closingToday: BriefingOpportunityRef[] = [];
  const closingIn3Days: BriefingOpportunityRef[] = [];
  const closingIn7Days: BriefingOpportunityRef[] = [];
  const closingIn15Days: BriefingOpportunityRef[] = [];

  for (const opp of active) {
    if (opp.verification_status === 'closed' || opp.user_status === 'applied' || !opp.application_deadline) {
      continue;
    }
    const delta = dayDelta(opp.application_deadline, today);
    if (delta < 0 || delta > 15) continue;
    const ref = toBriefingRef(opp, delta);
    if (delta === 0) closingToday.push(ref);
    else if (delta <= 3) closingIn3Days.push(ref);
    else if (delta <= 7) closingIn7Days.push(ref);
    else closingIn15Days.push(ref);
  }

  closingToday.sort((a, b) => (a.days_left ?? 0) - (b.days_left ?? 0));
  closingIn3Days.sort((a, b) => (a.days_left ?? 0) - (b.days_left ?? 0));
  closingIn7Days.sort((a, b) => (a.days_left ?? 0) - (b.days_left ?? 0));
  closingIn15Days.sort((a, b) => (a.days_left ?? 0) - (b.days_left ?? 0));

  // C. Upcoming examinations
  const in7Days: BriefingOpportunityRef[] = [];
  const in15Days: BriefingOpportunityRef[] = [];
  const in30Days: BriefingOpportunityRef[] = [];

  for (const opp of active) {
    if (!opp.exam_date) continue;
    const delta = dayDelta(opp.exam_date, today);
    if (delta < 0 || delta > 30) continue;
    const ref = toBriefingRef(opp, delta);
    if (delta <= 7) in7Days.push(ref);
    else if (delta <= 15) in15Days.push(ref);
    else in30Days.push(ref);
  }

  in7Days.sort((a, b) => (a.days_left ?? 0) - (b.days_left ?? 0));
  in15Days.sort((a, b) => (a.days_left ?? 0) - (b.days_left ?? 0));
  in30Days.sort((a, b) => (a.days_left ?? 0) - (b.days_left ?? 0));

  const revisedSchedules = params.recentChanges.filter(
    (c) => (c.old_dates?.exam_date || null) !== (c.new_dates?.exam_date || null)
  );

  // E. Personalized recommendations matching candidate profile
  const openOrUpcoming = active.filter((o) => o.verification_status !== 'closed');
  const sortNearest = (list: Opportunity[]) =>
    [...list]
      .sort((a, b) => {
        const na = nextActionableDate(a, today)?.date || '9999-12-31';
        const nb = nextActionableDate(b, today)?.date || '9999-12-31';
        return na.localeCompare(nb);
      })
      .slice(0, 8)
      .map((o) => {
        const n = nextActionableDate(o, today);
        return toBriefingRef(o, n ? dayDelta(n.date, today) : undefined);
      });

  const eceMatches = sortNearest(
    openOrUpcoming.filter(
      (o) => o.profile_fit_verified || /\bece\b|electronics|all graduates|all engineering/i.test(o.branch_eligibility || '')
    )
  );
  const batch2027Matches = sortNearest(
    openOrUpcoming.filter((o) => /2027/i.test(o.graduation_year_eligibility || ''))
  );
  const compensationMatches = sortNearest(
    openOrUpcoming.filter(
      (o) => o.profile_fit_verified && Boolean(o.compensation) && !/unpaid|not disclosed|free participation/i.test(o.compensation || '')
    )
  );
  const remoteMatches = sortNearest(
    openOrUpcoming.filter((o) => /remote/i.test(o.location_mode || '') || o.category === 'open_source' || o.category === 'fellowship')
  );
  const researchMatches = sortNearest(
    openOrUpcoming.filter((o) => o.category === 'research' || /research|ms by research|fellowship|phd/i.test(`${o.category} ${o.subcategory || ''}`))
  );

  // F. Scan Health
  const awaitingCount = params.opportunities.filter(
    (o) => !o.archived && (o.verification_status === 'awaiting_notification' || o.verification_status === 'needs_review')
  ).length;

  // G. Today's Action Plan ranked by urgency
  const actionPlan: DailyBriefingReport['todaysActionPlan'] = [];
  let rank = 1;

  for (const item of closingToday.slice(0, 3)) {
    actionPlan.push({
      rank: rank++,
      urgency: 'urgent',
      action: `Apply today: ${item.title}`,
      detail: `Deadline closes today (${item.application_deadline}). ${item.branch_eligibility || ''}`.trim(),
      opportunityId: item.id,
      url: item.official_application_url || item.source_url,
    });
  }
  for (const item of closingIn3Days.slice(0, 4)) {
    actionPlan.push({
      rank: rank++,
      urgency: 'high',
      action: `Complete application within ${item.days_left}d: ${item.title}`,
      detail: `Closes ${item.application_deadline}. ${item.date_notes || ''}`.trim(),
      opportunityId: item.id,
      url: item.official_application_url || item.source_url,
    });
  }
  for (const change of params.recentChanges.slice(0, 2)) {
    actionPlan.push({
      rank: rank++,
      urgency: 'high',
      action: `Verify revised date: ${change.opportunity_title || 'Tracked opportunity'}`,
      detail: `Updated from ${change.source_url}`,
      opportunityId: change.opportunity_id || undefined,
      url: change.source_url,
    });
  }
  for (const item of in7Days.slice(0, 3)) {
    actionPlan.push({
      rank: rank++,
      urgency: 'high',
      action: `Exam in ${item.days_left}d: ${item.title}`,
      detail: `Exam date ${item.exam_date}. Review admit card & syllabus.`,
      opportunityId: item.id,
      url: item.source_url,
    });
  }
  if (newlyDiscoveredItems.length > 0) {
    actionPlan.push({
      rank: rank++,
      urgency: 'normal',
      action: `Review ${newlyDiscoveredItems.length} newly discovered opportunity record(s)`,
      detail: newlyDiscoveredItems
        .slice(0, 3)
        .map((i) => i.title)
        .join(', '),
      opportunityId: newlyDiscoveredItems[0]?.id,
    });
  }
  if (actionPlan.length === 0) {
    actionPlan.push({
      rank: 1,
      urgency: 'normal',
      action: 'Review upcoming applications & tentative state notifications',
      detail: `${closingIn7Days.length + closingIn15Days.length} deadline(s) within 15 days; ${in15Days.length + in30Days.length} exam(s) within 30 days.`,
    });
  }

  return {
    briefingDate: today,
    generatedAt: now.toISOString(),
    timezone: 'Asia/Kolkata',
    newOpportunities: {
      count: newlyDiscoveredItems.length,
      emptyMessage: newlyDiscoveredItems.length === 0 ? BRIEFING_ZERO_NEW_MESSAGE : null,
      items: newlyDiscoveredItems.slice(0, 12),
    },
    deadlineAlerts: {
      closingToday,
      closingIn3Days,
      closingIn7Days,
      closingIn15Days,
    },
    upcomingExams: {
      in7Days,
      in15Days,
      in30Days,
      revisedSchedules,
    },
    dateChanges: params.recentChanges.slice(0, 10),
    personalizedOpportunities: {
      eceMatches,
      batch2027Matches,
      compensationMatches,
      remoteMatches,
      researchMatches,
    },
    scanHealth: {
      lastSuccessfulScanAt: params.latestScan?.completed_at || null,
      lastRunStatus: params.latestScan?.status || null,
      totalSourcesChecked: params.latestScan?.sources_scanned || 0,
      newlyDiscovered: params.latestScan?.records_added || 0,
      recordsUpdated: params.latestScan?.records_updated || 0,
      duplicatesSkipped: params.latestScan?.duplicates_skipped || 0,
      failedWebsites: Array.isArray(params.latestScan?.failed_sources)
        ? params.latestScan.failed_sources
        : [],
      awaitingVerificationCount: awaitingCount,
    },
    todaysActionPlan: actionPlan.slice(0, 8),
  };
}

export async function generateDailyBriefing(options?: {
  scanRunId?: string | null;
  now?: Date;
}): Promise<PersistedBriefingRow> {
  const client = db();
  const now = options?.now || new Date();
  const cutoffChanges = new Date(now.getTime() - 14 * 86400000).toISOString();

  const [oppRes, scanRes, changesRes] = await Promise.all([
    client.from('opportunities').select('*').eq('archived', false),
    client
      .from('scan_runs')
      .select('*')
      .in('status', ['completed', 'partial'])
      .order('completed_at', { ascending: false })
      .limit(1),
    client
      .from('date_changes')
      .select('id, opportunity_id, old_dates, new_dates, source_url, changed_at')
      .gte('changed_at', cutoffChanges)
      .order('changed_at', { ascending: false })
      .limit(20),
  ]);

  if (oppRes.error) throw oppRes.error;
  if (scanRes.error) throw scanRes.error;
  if (changesRes.error) throw changesRes.error;

  const opportunities = (oppRes.data || []) as unknown as Opportunity[];
  const titleMap = new Map(opportunities.map((o) => [o.id, o.title]));
  const latestScan = (scanRes.data?.[0] as unknown as ScanRun) || null;

  const recentChanges: DateChangeRecord[] = (changesRes.data || []).map((row) => ({
    id: String(row.id),
    opportunity_id: row.opportunity_id ? String(row.opportunity_id) : null,
    old_dates: (row.old_dates || {}) as Record<string, string | null>,
    new_dates: (row.new_dates || {}) as Record<string, string | null>,
    source_url: String(row.source_url),
    changed_at: String(row.changed_at),
    opportunity_title: row.opportunity_id ? titleMap.get(String(row.opportunity_id)) : undefined,
  }));

  const report = buildBriefingReportFromData({
    opportunities,
    latestScan,
    recentChanges,
    now,
  });

  const payload = {
    briefing_date: report.briefingDate,
    generated_at: report.generatedAt,
    scan_run_id: options?.scanRunId ?? latestScan?.id ?? null,
    report,
  };

  const { data: persisted, error: upsertErr } = await client
    .from('daily_briefings')
    .upsert(payload, { onConflict: 'briefing_date' })
    .select('*')
    .single();

  if (upsertErr || !persisted) {
    throw upsertErr || new Error('Failed to persist daily briefing in Supabase.');
  }

  return persisted as unknown as PersistedBriefingRow;
}

export async function getLatestBriefing(): Promise<PersistedBriefingRow | null> {
  const { data, error } = await db()
    .from('daily_briefings')
    .select('*')
    .order('briefing_date', { ascending: false })
    .limit(1);

  if (error) throw error;
  return (data?.[0] as unknown as PersistedBriefingRow) || null;
}

export async function deliverDailyBriefingNotification(
  row?: PersistedBriefingRow
): Promise<{ briefing: PersistedBriefingRow; deliveries: ChannelResult[] }> {
  const briefing = row || (await generateDailyBriefing());
  const r = briefing.report;

  const urgentDeadlines = r.deadlineAlerts.closingToday.length + r.deadlineAlerts.closingIn3Days.length;
  const upcomingExams = r.upcomingExams.in7Days.length;
  const summaryLines = [
    r.newOpportunities.count > 0
      ? `New discovered: ${r.newOpportunities.count}`
      : 'No new discoveries in the last 24h (all active sources monitored).',
    `Deadlines today / <=3 days: ${urgentDeadlines} | Exams within 7 days: ${upcomingExams}`,
    r.todaysActionPlan[0] ? `Top action: ${r.todaysActionPlan[0].action}` : null,
  ].filter(Boolean);

  const deliveries = await sendNotice(
    {
      title: DAILY_BRIEFING_NOTIFICATION_TITLE,
      body: summaryLines.join('\n'),
      url: '/?tab=overview#daily-briefing',
      tag: `daily-briefing-${briefing.briefing_date}`,
    },
    {
      notificationType: 'daily_briefing',
      dedupeKey: `daily_briefing:${briefing.briefing_date}`,
    }
  );

  const deliveredOrDeduped = deliveries.some((d) => d.ok);
  if (deliveredOrDeduped && !briefing.notification_sent_at) {
    const sentAt = new Date().toISOString();
    await db()
      .from('daily_briefings')
      .update({ notification_sent_at: sentAt })
      .eq('id', briefing.id);
    briefing.notification_sent_at = sentAt;
  }

  return { briefing, deliveries };
}
