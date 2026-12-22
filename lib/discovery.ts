import { db } from './db';
import {
  buildDedupeKey,
  cleanTrackingUrl,
  computeNextReminderDate,
  todayInIST,
} from './dedupe';
import { domainFor, OFFICIAL_DOMAINS, SEARCH_JOBS } from './sources';
import type { Category, Opportunity, ScanRun } from './types';
import { fetchOfficialPage, parseAndVerify } from './verification';

const DOMAIN_BATCH_SIZE = 8;
const CONCURRENCY = 5;
const DISCOVERY_BUDGET_MS = 28000;
const LOCK_STALE_MS = 3 * 60 * 1000;
const MAX_REFRESH_PER_RUN = 10;

export type DiscoveryResult = {
  scanRunId: string | null;
  status: 'completed' | 'partial' | 'failed';
  sourcesScanned: number;
  added: number;
  updated: number;
  skipped: number;
  closedMarked: number;
  dateChangesDetected: number;
  failedSources: string[];
  errors: string[];
  pausedReason?: string;
};

export type LockedDiscoveryResponse =
  | { locked: true; activeRun: ScanRun; error: string }
  | { locked: false; scanRun: ScanRun | null; discovery: DiscoveryResult };

export function chunkDomainClauses(domains: string[], baseQuery: string): string[] {
  const baseWords = baseQuery.trim().split(/\s+/).length;
  const maxDomains = Math.max(1, Math.min(DOMAIN_BATCH_SIZE, Math.floor((30 - baseWords) / 2)));
  const chunks: string[] = [];
  for (let i = 0; i < domains.length; i += maxDomains) {
    const slice = domains.slice(i, i + maxDomains);
    chunks.push(`${baseQuery} (${slice.map((d) => `site:${d}`).join(' OR ')})`);
  }
  return chunks;
}

async function serperSearchWithRetry(query: string, apiKey: string, maxAttempts = 3): Promise<Array<{ link?: string }>> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 9000);
    try {
      const response = await fetch('https://google.serper.dev/search', {
        method: 'POST',
        headers: {
          'X-API-KEY': apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ q: query, num: 6, gl: 'in' }),
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (response.ok) {
        const json = (await response.json()) as { organic?: Array<{ link?: string }> };
        return json.organic || [];
      }

      if (response.status >= 400 && response.status < 500 && response.status !== 429) {
        throw new Error(`Serper HTTP ${response.status}`);
      }
      lastError = new Error(`Serper HTTP ${response.status}`);
    } catch (error) {
      clearTimeout(timer);
      lastError = error;
    }

    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 600 * Math.pow(2, attempt - 1)));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

async function runPool<T>(items: T[], concurrency: number, worker: (item: T) => Promise<void>) {
  let index = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) {
      const current = index++;
      await worker(items[current]);
    }
  });
  await Promise.all(workers);
}

function datesDiffer(
  existing: Pick<Opportunity, 'application_open_date' | 'application_deadline' | 'exam_date' | 'result_date'>,
  next: { application_open_date: string | null; application_deadline: string | null; exam_date: string | null; result_date: string | null }
): boolean {
  return (
    (existing.application_open_date || null) !== (next.application_open_date || null) ||
    (existing.application_deadline || null) !== (next.application_deadline || null) ||
    (existing.exam_date || null) !== (next.exam_date || null) ||
    (existing.result_date || null) !== (next.result_date || null)
  );
}

async function closeExpiredOpportunities(today: string): Promise<number> {
  const client = db();
  const { data: expired, error } = await client
    .from('opportunities')
    .select('id')
    .eq('archived', false)
    .neq('verification_status', 'closed')
    .lt('application_deadline', today);

  if (error) throw error;
  if (!expired?.length) return 0;

  const ids = expired.map((row) => row.id as string);
  const { error: updateErr } = await client
    .from('opportunities')
    .update({ verification_status: 'closed' })
    .in('id', ids);

  if (updateErr) throw updateErr;
  return ids.length;
}

export async function runDiscovery(scanRunId: string | null = null): Promise<DiscoveryResult> {
  const startedAt = Date.now();
  const today = todayInIST();
  const client = db();

  const result: DiscoveryResult = {
    scanRunId,
    status: 'completed',
    sourcesScanned: 0,
    added: 0,
    updated: 0,
    skipped: 0,
    closedMarked: 0,
    dateChangesDetected: 0,
    failedSources: [],
    errors: [],
  };

  // Step 1: Close past-deadline active rows automatically in DB
  result.closedMarked = await closeExpiredOpportunities(today);

  // Load existing index for deduplication and staleness refresh
  const { data: existingData, error: existingErr } = await client
    .from('opportunities')
    .select(
      'id, dedupe_key, title, category, organization, cycle_year, source_url, official_notification_url, application_open_date, application_deadline, exam_date, result_date, date_status, verification_status, user_status, reminder_state, last_verified_at, archived'
    )
    .eq('archived', false)
    .order('last_verified_at', { ascending: true, nullsFirst: true });

  if (existingErr) throw existingErr;

  const existingRows = (existingData || []) as unknown as Opportunity[];
  const byDedupeKey = new Map<string, Opportunity>();
  const byUrl = new Map<string, Opportunity>();

  for (const row of existingRows) {
    if (row.dedupe_key) byDedupeKey.set(row.dedupe_key, row);
    byUrl.set(cleanTrackingUrl(row.source_url), row);
    if (row.official_notification_url) byUrl.set(cleanTrackingUrl(row.official_notification_url), row);
  }

  // Step 2: Refresh existing non-closed records against their official websites (tracks date changes & site reachability)
  const candidatesToRefresh = existingRows
    .filter((row) => row.verification_status !== 'closed')
    .slice(0, MAX_REFRESH_PER_RUN);

  const uniqueRefreshMap = new Map<string, { url: string; rows: Opportunity[] }>();
  for (const row of candidatesToRefresh) {
    const checkUrl = cleanTrackingUrl(row.official_notification_url || row.source_url);
    const existingEntry = uniqueRefreshMap.get(checkUrl);
    if (existingEntry) {
      existingEntry.rows.push(row);
    } else {
      uniqueRefreshMap.set(checkUrl, { url: checkUrl, rows: [row] });
    }
  }

  const hasOpenAi = Boolean(process.env.OPENAI_API_KEY);
  await runPool([...uniqueRefreshMap.values()], CONCURRENCY, async (entry) => {
    if (Date.now() - startedAt > DISCOVERY_BUDGET_MS * 0.45) return;
    result.sourcesScanned++;

    const page = await fetchOfficialPage(entry.url, { maxAttempts: 1, timeoutMs: 5000 });
    if (!page.ok) {
      result.failedSources.push(`${entry.url} (${page.error || `HTTP ${page.status}`})`);
      return;
    }

    for (const row of entry.rows) {
      const checkedIso = new Date().toISOString();
      if (hasOpenAi && page.text.length >= 120) {
        try {
          const verified = await parseAndVerify(entry.url, row.category, page.text, row.organization);
          if (verified) {
            const changed = datesDiffer(row, verified);
            const nextState = { ...(row.reminder_state || {}) };
            if (changed) {
              // Clear prior reminder cadence markers for modified dates so revised reminders fire promptly
              for (const k of Object.keys(nextState)) {
                if (k.startsWith('application_deadline:') || k.startsWith('exam_date:')) {
                  delete nextState[k];
                }
              }
              const { error: dcErr } = await client.from('date_changes').insert({
                opportunity_id: row.id,
                old_dates: {
                  application_open_date: row.application_open_date,
                  application_deadline: row.application_deadline,
                  exam_date: row.exam_date,
                  result_date: row.result_date,
                },
                new_dates: {
                  application_open_date: verified.application_open_date,
                  application_deadline: verified.application_deadline,
                  exam_date: verified.exam_date,
                  result_date: verified.result_date,
                },
                source_url: page.finalUrl || entry.url,
              });
              if (dcErr) throw dcErr;
              result.dateChangesDetected++;
            }

            const nextReminder = computeNextReminderDate(
              {
                archived: row.archived,
                verification_status: verified.verification_status,
                user_status: row.user_status,
                application_open_date: verified.application_open_date,
                application_deadline: verified.application_deadline,
                exam_date: verified.exam_date,
                result_date: verified.result_date,
                reminder_state: nextState,
              },
              today
            );

            const { error: updErr } = await client
              .from('opportunities')
              .update({
                summary: verified.summary,
                eligibility_summary: verified.eligibility_summary,
                eligibility_criteria: verified.eligibility_criteria,
                branch_eligibility: verified.branch_eligibility,
                graduation_year_eligibility: verified.graduation_year_eligibility,
                application_open_date: verified.application_open_date,
                application_deadline: verified.application_deadline,
                exam_date: verified.exam_date,
                result_date: verified.result_date,
                programme_start_date: verified.programme_start_date,
                programme_end_date: verified.programme_end_date,
                date_notes: verified.date_notes,
                date_status: verified.date_status,
                dates_verified: verified.dates_verified,
                verification_status: verified.verification_status,
                next_reminder_date: nextReminder,
                reminder_state: nextState,
                evidence: verified.evidence,
                last_verified_at: checkedIso,
              })
              .eq('id', row.id);

            if (updErr) throw updErr;
            result.updated++;
            continue;
          }
        } catch (error) {
          result.errors.push(`${row.title}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }

      // Even without OpenAI, persist fresh official reachability timestamp & recalculated next reminder date
      const recalculatedReminder = computeNextReminderDate(row, today);
      const { error: touchErr } = await client
        .from('opportunities')
        .update({
          last_verified_at: checkedIso,
          next_reminder_date: recalculatedReminder,
        })
        .eq('id', row.id);
      if (touchErr) throw touchErr;
      result.updated++;
    }
  });

  // Step 3: Live web discovery via Serper + OpenAI across all monitored domains
  const serperKey = process.env.SERPER_API_KEY;
  const openAiKey = process.env.OPENAI_API_KEY;
  if (!serperKey || !openAiKey) {
    const missing = [
      !serperKey ? 'SERPER_API_KEY' : null,
      !openAiKey ? 'OPENAI_API_KEY' : null,
    ].filter(Boolean);
    result.pausedReason = `Web discovery paused: add ${missing.join(' and ')} in Vercel Environment Variables to search new notifications automatically. Official URL status monitoring, deadline closure, reminders, and Daily Briefing remain active.`;
    result.errors.push(result.pausedReason);
    result.status = result.failedSources.length > 0 ? 'partial' : 'completed';
    return result;
  }

  const candidateLinks: Array<{ url: string; category: Category; domain: string }> = [];
  const seenUrls = new Set<string>();

  for (const job of SEARCH_JOBS) {
    if (Date.now() - startedAt > DISCOVERY_BUDGET_MS * 0.72) break;
    const domains = OFFICIAL_DOMAINS[job.category] || [];
    const queries = domains.length ? chunkDomainClauses(domains, job.query).slice(0, 2) : [job.query];

    for (const q of queries) {
      if (Date.now() - startedAt > DISCOVERY_BUDGET_MS * 0.72) break;
      try {
        const organic = await serperSearchWithRetry(q, serperKey);
        for (const item of organic) {
          if (!item.link) continue;
          const clean = cleanTrackingUrl(item.link);
          const matchedDomain = domainFor(clean);
          if (!matchedDomain || seenUrls.has(clean)) continue;
          seenUrls.add(clean);
          candidateLinks.push({ url: clean, category: job.category, domain: matchedDomain });
        }
      } catch (error) {
        result.errors.push(`Search (${job.category}): ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  await runPool(candidateLinks.slice(0, 18), CONCURRENCY, async (candidate) => {
    if (Date.now() - startedAt > DISCOVERY_BUDGET_MS) return;
    result.sourcesScanned++;

    const page = await fetchOfficialPage(candidate.url);
    if (!page.ok) {
      result.failedSources.push(`${candidate.url} (${page.error || `HTTP ${page.status}`})`);
      return;
    }

    try {
      const verified = await parseAndVerify(candidate.url, candidate.category, page.text);
      if (!verified) {
        result.skipped++;
        return;
      }

      const dedupeKey = buildDedupeKey(verified.organization, verified.title, verified.cycle_year);
      const existing = byDedupeKey.get(dedupeKey) || byUrl.get(cleanTrackingUrl(verified.source_url));

      if (existing) {
        const changed = datesDiffer(existing, verified);
        if (!changed && existing.verification_status === verified.verification_status) {
          result.skipped++;
          return;
        }

        const nextState = { ...(existing.reminder_state || {}) };
        if (changed) {
          for (const k of Object.keys(nextState)) {
            if (k.startsWith('application_deadline:') || k.startsWith('exam_date:')) {
              delete nextState[k];
            }
          }
          const { error: dcErr } = await client.from('date_changes').insert({
            opportunity_id: existing.id,
            old_dates: {
              application_open_date: existing.application_open_date,
              application_deadline: existing.application_deadline,
              exam_date: existing.exam_date,
              result_date: existing.result_date,
            },
            new_dates: {
              application_open_date: verified.application_open_date,
              application_deadline: verified.application_deadline,
              exam_date: verified.exam_date,
              result_date: verified.result_date,
            },
            source_url: verified.official_notification_url,
          });
          if (dcErr) throw dcErr;
          result.dateChangesDetected++;
        }

        const nextReminder = computeNextReminderDate(
          {
            archived: existing.archived,
            verification_status: verified.verification_status,
            user_status: existing.user_status,
            application_open_date: verified.application_open_date,
            application_deadline: verified.application_deadline,
            exam_date: verified.exam_date,
            result_date: verified.result_date,
            reminder_state: nextState,
          },
          today
        );

        const { error: updErr } = await client
          .from('opportunities')
          .update({
            ...verified,
            dedupe_key: existing.dedupe_key || dedupeKey,
            source_domain: candidate.domain,
            next_reminder_date: nextReminder,
            reminder_state: nextState,
            last_verified_at: new Date().toISOString(),
          })
          .eq('id', existing.id);

        if (updErr) throw updErr;
        result.updated++;
      } else {
        const nextReminder = computeNextReminderDate(
          {
            archived: false,
            verification_status: verified.verification_status,
            user_status: 'not_reviewed',
            application_open_date: verified.application_open_date,
            application_deadline: verified.application_deadline,
            exam_date: verified.exam_date,
            result_date: verified.result_date,
            reminder_state: {},
          },
          today
        );

        const { error: insErr } = await client.from('opportunities').upsert(
          {
            ...verified,
            dedupe_key: dedupeKey,
            source_domain: candidate.domain,
            user_status: 'not_reviewed',
            next_reminder_date: nextReminder,
            last_verified_at: new Date().toISOString(),
            archived: false,
          },
          { onConflict: 'dedupe_key' }
        );

        if (insErr) throw insErr;
        result.added++;
      }
    } catch (error) {
      result.errors.push(`${candidate.url}: ${error instanceof Error ? error.message : String(error)}`);
    }
  });

  if (result.errors.length > 0 || result.failedSources.length > 0) {
    result.status = result.added > 0 || result.updated > 0 ? 'partial' : 'completed';
  }

  return result;
}

export async function runDiscoveryWithLock(triggerType: 'manual' | 'scheduled'): Promise<LockedDiscoveryResponse> {
  const client = db();
  const staleCutoff = new Date(Date.now() - LOCK_STALE_MS).toISOString();

  // Check for an active running scan within the last 3 minutes
  const { data: activeRuns, error: lockCheckErr } = await client
    .from('scan_runs')
    .select('*')
    .eq('status', 'running')
    .gte('started_at', staleCutoff)
    .order('started_at', { ascending: false })
    .limit(1);

  if (lockCheckErr) throw lockCheckErr;

  if (activeRuns && activeRuns.length > 0) {
    const activeRun = activeRuns[0] as ScanRun;
    return {
      locked: true,
      activeRun,
      error: `A ${activeRun.trigger_type} scan is already running since ${new Date(activeRun.started_at).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })} IST.`,
    };
  }

  // Insert lock row before doing work
  const { data: createdRun, error: insertRunErr } = await client
    .from('scan_runs')
    .insert({
      trigger_type: triggerType,
      status: 'running',
      started_at: new Date().toISOString(),
    })
    .select('*')
    .single();

  if (insertRunErr || !createdRun) {
    throw insertRunErr || new Error('Failed to create scan_runs lock record.');
  }

  const scanRunId = String(createdRun.id);

  try {
    const discovery = await runDiscovery(scanRunId);
    const finalStatus: 'completed' | 'partial' | 'failed' =
      discovery.errors.length > 0 && discovery.added === 0 && discovery.updated === 0 && !discovery.pausedReason
        ? 'failed'
        : discovery.errors.length > 0 || discovery.failedSources.length > 0
          ? 'partial'
          : 'completed';

    discovery.status = finalStatus;

    const { data: updatedRun, error: finishErr } = await client
      .from('scan_runs')
      .update({
        status: finalStatus,
        completed_at: new Date().toISOString(),
        sources_scanned: discovery.sourcesScanned,
        records_added: discovery.added,
        records_updated: discovery.updated,
        duplicates_skipped: discovery.skipped,
        failed_sources: discovery.failedSources.slice(0, 50),
        error_message: discovery.errors.length ? discovery.errors.slice(0, 5).join(' | ').slice(0, 600) : null,
        summary: {
          closedMarked: discovery.closedMarked,
          dateChangesDetected: discovery.dateChangesDetected,
          pausedReason: discovery.pausedReason || null,
        },
      })
      .eq('id', scanRunId)
      .select('*')
      .single();

    if (finishErr) throw finishErr;

    return {
      locked: false,
      scanRun: updatedRun as ScanRun,
      discovery,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await client
      .from('scan_runs')
      .update({
        status: 'failed',
        completed_at: new Date().toISOString(),
        error_message: message.slice(0, 600),
      })
      .eq('id', scanRunId);
    throw error;
  }
}
