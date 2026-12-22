import { db } from './db';
import { buildDedupeKey, cleanTrackingUrl, computeNextReminderDate, todayInIST } from './dedupe';
import { domainFor } from './sources';
import { RESEARCH_SEED, type SeedOpportunity } from '@/data/research-seed';

export type ImportSummary = {
  totalSeed: number;
  imported: number;
  updated: number;
  skipped: number;
  verifiedCount: number;
  tentativeCount: number;
  awaitingCount: number;
  needsReviewCount: number;
  closedCount: number;
  errors: string[];
};

export function normalizeSeedRow(item: SeedOpportunity, checkedAtIso: string) {
  const dedupeKey = buildDedupeKey(item.organization, item.title, item.cycle_year);
  const cleanSource = cleanTrackingUrl(item.source_url);
  const cleanNotif = cleanTrackingUrl(item.official_notification_url);
  const cleanApply = cleanTrackingUrl(item.official_application_url);
  const today = todayInIST(new Date(checkedAtIso));

  let verificationStatus = item.verification_status;
  if (
    item.application_deadline &&
    item.application_deadline < today &&
    verificationStatus !== 'closed'
  ) {
    verificationStatus = 'closed';
  }

  const nextReminderDate = computeNextReminderDate(
    {
      archived: false,
      verification_status: verificationStatus,
      user_status: item.user_status || 'not_reviewed',
      application_open_date: item.application_open_date,
      application_deadline: item.application_deadline,
      exam_date: item.exam_date,
      result_date: item.result_date,
      reminder_state: {},
    },
    today
  );

  const sourceDomain =
    domainFor(cleanSource) ||
    (() => {
      try {
        return new URL(cleanSource).hostname.replace(/^www\./, '');
      } catch {
        return 'official.gov.in';
      }
    })();

  return {
    dedupe_key: dedupeKey,
    title: item.title,
    category: item.category,
    subcategory: item.subcategory,
    organization: item.organization,
    cycle_year: item.cycle_year,
    summary: item.summary,
    eligibility_summary: item.eligibility_criteria,
    eligibility_criteria: item.eligibility_criteria,
    branch_eligibility: item.branch_eligibility,
    graduation_year_eligibility: item.graduation_year_eligibility,
    location_mode: item.location_mode,
    physical_test_required: item.physical_test_required,
    source_url: cleanSource,
    official_notification_url: cleanNotif,
    official_application_url: cleanApply,
    source_research_link: item.source_research_link,
    source_domain: sourceDomain,
    application_open_date: item.application_open_date,
    application_deadline: item.application_deadline,
    exam_date: item.exam_date,
    result_date: item.result_date,
    programme_start_date: item.programme_start_date,
    programme_end_date: item.programme_end_date,
    date_notes: item.date_notes,
    date_status: item.date_status,
    dates_verified: verificationStatus === 'verified',
    verification_status: verificationStatus,
    user_status: item.user_status || 'not_reviewed',
    next_reminder_date: nextReminderDate,
    confidence: verificationStatus === 'verified' ? 0.95 : verificationStatus === 'tentative' ? 0.7 : 0.5,
    profile_fit_verified: item.profile_fit_verified,
    compensation: item.compensation,
    evidence: [
      {
        field: 'research_import',
        quote: `${item.date_notes} (Source: ${item.source_research_link})`,
      },
    ],
    last_verified_at: checkedAtIso,
    archived: false,
  };
}

/**
 * Permanent, idempotent database importer for the normalized research dataset.
 * Never overwrites an existing record's user_status, reminder_state, or last_reminded_at.
 */
export async function importResearchCatalog(
  rows: ReturnType<typeof normalizeSeedRow>[] = RESEARCH_SEED.map((item) =>
    normalizeSeedRow(item, new Date().toISOString())
  )
): Promise<ImportSummary> {
  const client = db();
  const summary: ImportSummary = {
    totalSeed: rows.length,
    imported: 0,
    updated: 0,
    skipped: 0,
    verifiedCount: 0,
    tentativeCount: 0,
    awaitingCount: 0,
    needsReviewCount: 0,
    closedCount: 0,
    errors: [],
  };

  // Deduplicate input batch by dedupe_key first
  const dedupedMap = new Map<string, ReturnType<typeof normalizeSeedRow>>();
  for (const row of rows) {
    if (!dedupedMap.has(row.dedupe_key)) {
      dedupedMap.set(row.dedupe_key, row);
    } else {
      summary.skipped++;
    }
  }
  const uniqueRows = [...dedupedMap.values()];

  const { data: existingRows, error: fetchError } = await client
    .from('opportunities')
    .select('id, dedupe_key, user_status, reminder_state, last_reminded_at, archived');
  if (fetchError) throw fetchError;

  const existingByKey = new Map(
    (existingRows || [])
      .filter((r) => Boolean(r.dedupe_key))
      .map((r) => [String(r.dedupe_key), r])
  );

  for (const row of uniqueRows) {
    if (row.verification_status === 'verified') summary.verifiedCount++;
    else if (row.verification_status === 'tentative') summary.tentativeCount++;
    else if (row.verification_status === 'awaiting_notification') summary.awaitingCount++;
    else if (row.verification_status === 'needs_review') summary.needsReviewCount++;
    else if (row.verification_status === 'closed') summary.closedCount++;

    const existing = existingByKey.get(row.dedupe_key);
    const payload = existing
      ? {
          ...row,
          user_status: existing.user_status,
          reminder_state: existing.reminder_state,
          last_reminded_at: existing.last_reminded_at,
          archived: existing.archived,
          next_reminder_date: computeNextReminderDate({
            archived: Boolean(existing.archived),
            verification_status: row.verification_status,
            user_status: (existing.user_status || 'not_reviewed') as SeedOpportunity['user_status'] & string,
            application_open_date: row.application_open_date,
            application_deadline: row.application_deadline,
            exam_date: row.exam_date,
            result_date: row.result_date,
            reminder_state: (existing.reminder_state || {}) as Record<string, string>,
          }),
        }
      : row;

    const { error } = await client
      .from('opportunities')
      .upsert(payload, { onConflict: 'dedupe_key' });

    if (error) {
      summary.errors.push(`${row.title}: ${error.message}`);
    } else if (existing) {
      summary.updated++;
    } else {
      summary.imported++;
    }
  }

  return summary;
}
