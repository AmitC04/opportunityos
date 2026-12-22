import { db } from './db';
import {
  buildDedupeKey,
  cleanTrackingUrl,
  computeNextReminderDate,
  todayInIST,
} from './dedupe';
import {
  ATS_CAREER_FEEDS,
  domainFor,
  OFFICIAL_DOMAINS,
  OFFICIAL_PORTAL_FEEDS,
  SEARCH_JOBS,
  type AtsCareerFeed,
} from './sources';
import type { Category, Opportunity, ScanRun } from './types';
import {
  deterministicVerifyPortalNotice,
  extractDatesFromText,
  fetchOfficialPage,
  parseAndVerify,
  stripHtmlToText,
  verifyOfficialAtsPosting,
  type VerifiedOpportunity,
} from './verification';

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

async function serperSearchWithRetry(query: string, apiKey: string, maxAttempts = 2): Promise<Array<{ link?: string }>> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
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
      await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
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

async function upsertVerifiedCandidate(params: {
  verified: VerifiedOpportunity;
  domain: string;
  today: string;
  byDedupeKey: Map<string, Opportunity>;
  byUrl: Map<string, Opportunity>;
  result: DiscoveryResult;
}) {
  const { verified, domain, today, byDedupeKey, byUrl, result } = params;
  const client = db();
  const dedupeKey = buildDedupeKey(verified.organization, verified.title, verified.cycle_year);
  const cleanSrc = cleanTrackingUrl(verified.source_url);
  const existing = byDedupeKey.get(dedupeKey) || byUrl.get(cleanSrc);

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
        source_domain: domain,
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

    const { data: inserted, error: insErr } = await client
      .from('opportunities')
      .upsert(
        {
          ...verified,
          dedupe_key: dedupeKey,
          source_domain: domain,
          user_status: 'not_reviewed',
          next_reminder_date: nextReminder,
          last_verified_at: new Date().toISOString(),
          archived: false,
        },
        { onConflict: 'dedupe_key' }
      )
      .select('id')
      .single();

    if (insErr) throw insErr;
    if (inserted) {
      byDedupeKey.set(dedupeKey, { ...verified, id: inserted.id, dedupe_key: dedupeKey } as unknown as Opportunity);
      byUrl.set(cleanSrc, { ...verified, id: inserted.id, dedupe_key: dedupeKey } as unknown as Opportunity);
    }
    result.added++;
  }
}

async function fetchAtsFeedCandidates(feed: AtsCareerFeed): Promise<VerifiedOpportunity[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5500);
  try {
    const response = await fetch(feed.endpoint, {
      headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const json = (await response.json()) as Record<string, unknown>;
    const rawList: Array<Record<string, unknown>> =
      feed.provider === 'greenhouse' || feed.provider === 'ashby'
        ? Array.isArray(json.jobs)
          ? (json.jobs as Array<Record<string, unknown>>)
          : []
        : Array.isArray(json)
          ? (json as unknown as Array<Record<string, unknown>>)
          : [];

    const verifiedList: VerifiedOpportunity[] = [];
    for (const item of rawList) {
      if (verifiedList.length >= 4) break; // cap per company per scan so no single employer floods dashboard
      const title = String(item.title || item.text || '').trim();
      const loc =
        typeof (item.location as { name?: string })?.name === 'string'
          ? String((item.location as { name: string }).name)
          : typeof (item.categories as { location?: string })?.location === 'string'
            ? String((item.categories as { location: string }).location)
            : typeof item.location === 'string'
              ? item.location
              : '';
      const rawContent = String(item.content || item.descriptionPlain || item.descriptionHtml || '');
      const { text } = stripHtmlToText(rawContent);
      const applyUrl = String(item.absolute_url || item.hostedUrl || item.jobUrl || item.applyUrl || '').trim();
      if (!applyUrl.startsWith('http')) continue;

      const verified = verifyOfficialAtsPosting({
        organization: feed.organization,
        title,
        location: loc,
        descriptionText: text || rawContent,
        applyUrl,
        officialHomeDomain: feed.officialHomeDomain,
      });
      if (verified) verifiedList.push(verified);
    }

    return verifiedList;
  } catch (error) {
    clearTimeout(timer);
    throw error;
  }
}

function parsePibRssItems(xml: string): Array<{ title: string; link: string; description: string }> {
  const items: Array<{ title: string; link: string; description: string }> = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemRegex.exec(xml)) !== null) {
    const block = match[1];
    const title = (block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/<!\[CDATA\[|\]\]>/g, '').trim();
    const link = (block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || '').replace(/<!\[CDATA\[|\]\]>/g, '').trim();
    const description = (block.match(/<description>([\s\S]*?)<\/description>/i)?.[1] || '').replace(/<!\[CDATA\[|\]\]>/g, '').trim();
    if (
      title &&
      link &&
      /\b(recruitment|examination|upsc|ssc|fellowship|scholarship|admission|trainee|scientist|gate|jam|cmat|nta|isro|drdo|barc)\b/i.test(
        `${title} ${description}`
      )
    ) {
      items.push({ title, link, description });
    }
  }
  return items.slice(0, 6);
}

function extractPortalNoticeLinks(baseUrl: string, rawHtml: string): Array<{ url: string; label: string }> {
  const links: Array<{ url: string; label: string }> = [];
  const seen = new Set<string>();
  const anchorRegex = /<a\s+[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;

  while ((match = anchorRegex.exec(rawHtml)) !== null && links.length < 4) {
    const href = match[1].trim();
    const label = match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!href || href.startsWith('#') || href.startsWith('javascript:') || label.length < 10) continue;
    if (
      !/\b(recruitment|notification|advertisement|apply|admission|fellowship|scholarship|internship|summer|2027|exam|schedule|calendar)\b/i.test(
        label
      )
    ) {
      continue;
    }

    try {
      const resolved = cleanTrackingUrl(new URL(href, baseUrl).toString());
      if (!domainFor(resolved) || seen.has(resolved)) continue;
      seen.add(resolved);
      links.push({ url: resolved, label });
    } catch {
      // ignore invalid URL
    }
  }
  return links;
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

  // Phase 0: Close expired applications automatically
  result.closedMarked = await closeExpiredOpportunities(today);

  // Load current records for deduplication and staleness monitoring
  const { data: existingData, error: existingErr } = await client
    .from('opportunities')
    .select(
      'id, dedupe_key, title, category, subcategory, organization, cycle_year, source_url, official_notification_url, application_open_date, application_deadline, exam_date, result_date, date_status, verification_status, user_status, reminder_state, last_verified_at, archived'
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

  // Phase 1: Monitor existing open/tentative records (live status, dates, and official site checks)
  const candidatesToRefresh = existingRows
    .filter((row) => row.verification_status !== 'closed')
    .slice(0, MAX_REFRESH_PER_RUN);

  const uniqueRefreshMap = new Map<string, { url: string; rows: Opportunity[] }>();
  for (const row of candidatesToRefresh) {
    const checkUrl = cleanTrackingUrl(row.official_notification_url || row.source_url);
    const existingEntry = uniqueRefreshMap.get(checkUrl);
    if (existingEntry) existingEntry.rows.push(row);
    else uniqueRefreshMap.set(checkUrl, { url: checkUrl, rows: [row] });
  }

  const hasOpenAi = Boolean(process.env.OPENAI_API_KEY);
  await runPool([...uniqueRefreshMap.values()], CONCURRENCY, async (entry) => {
    if (Date.now() - startedAt > DISCOVERY_BUDGET_MS * 0.35) return;
    result.sourcesScanned++;

    const page = await fetchOfficialPage(entry.url, { maxAttempts: 1, timeoutMs: 4500 });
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
            await upsertVerifiedCandidate({
              verified,
              domain: domainFor(entry.url) || new URL(entry.url).hostname.replace(/^www\./, ''),
              today,
              byDedupeKey,
              byUrl,
              result,
            });
            continue;
          }
        } catch (error) {
          result.errors.push(`${row.title}: ${error instanceof Error ? error.message : String(error)}`);
        }
      } else {
        // Keyless deterministic date verification on live fetched HTML
        const extracted = extractDatesFromText(page.text);
        if (extracted.deadline && extracted.deadline !== row.application_deadline && !extracted.isTentative) {
          const nextState = { ...(row.reminder_state || {}) };
          for (const k of Object.keys(nextState)) {
            if (k.startsWith('application_deadline:')) delete nextState[k];
          }
          await client.from('date_changes').insert({
            opportunity_id: row.id,
            old_dates: {
              application_open_date: row.application_open_date,
              application_deadline: row.application_deadline,
              exam_date: row.exam_date,
              result_date: row.result_date,
            },
            new_dates: {
              application_open_date: extracted.openDate || row.application_open_date,
              application_deadline: extracted.deadline,
              exam_date: extracted.examDate || row.exam_date,
              result_date: row.result_date,
            },
            source_url: page.finalUrl || entry.url,
          });
          result.dateChangesDetected++;
          await client
            .from('opportunities')
            .update({
              application_deadline: extracted.deadline,
              reminder_state: nextState,
              last_verified_at: checkedIso,
            })
            .eq('id', row.id);
          result.updated++;
          continue;
        }
      }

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

  // Phase 2: Keyless Official Tech Career ATS Boards (Internship + Full-Time + ECE/Embedded + AI/ML/Data + Research)
  const dayRotation = new Date().getUTCDate();
  const rotatedAts = [
    ...ATS_CAREER_FEEDS.slice(dayRotation % ATS_CAREER_FEEDS.length),
    ...ATS_CAREER_FEEDS.slice(0, dayRotation % ATS_CAREER_FEEDS.length),
  ].slice(0, 8);

  await runPool(rotatedAts, CONCURRENCY, async (feed) => {
    if (Date.now() - startedAt > DISCOVERY_BUDGET_MS * 0.65) return;
    result.sourcesScanned++;
    try {
      const candidates = await fetchAtsFeedCandidates(feed);
      for (const verified of candidates) {
        await upsertVerifiedCandidate({
          verified,
          domain: feed.officialHomeDomain,
          today,
          byDedupeKey,
          byUrl,
          result,
        });
      }
    } catch (error) {
      result.failedSources.push(`${feed.organization} Careers (${error instanceof Error ? error.message : String(error)})`);
    }
  });

  // Phase 3: Keyless Official Govt / PSU / PG / Research / Scholarship / Open-Source Portals & PIB RSS Crawler
  const rotatedPortals = [
    ...OFFICIAL_PORTAL_FEEDS.slice(dayRotation % OFFICIAL_PORTAL_FEEDS.length),
    ...OFFICIAL_PORTAL_FEEDS.slice(0, dayRotation % OFFICIAL_PORTAL_FEEDS.length),
  ].slice(0, 10);

  await runPool(rotatedPortals, CONCURRENCY, async (portal) => {
    if (Date.now() - startedAt > DISCOVERY_BUDGET_MS * 0.9) return;
    result.sourcesScanned++;
    const page = await fetchOfficialPage(portal.url, { maxAttempts: 1, timeoutMs: 4500 });
    if (!page.ok) {
      result.failedSources.push(`${portal.url} (${page.error || `HTTP ${page.status}`})`);
      return;
    }

    if (portal.kind === 'pib_rss') {
      const rssItems = parsePibRssItems(page.rawHtml);
      for (const item of rssItems.slice(0, 3)) {
        if (byUrl.has(cleanTrackingUrl(item.link))) {
          result.skipped++;
          continue;
        }
        const subPage = await fetchOfficialPage(item.link, { maxAttempts: 1, timeoutMs: 4000 });
        if (!subPage.ok) continue;
        const verified = hasOpenAi
          ? await parseAndVerify(item.link, portal.category, subPage.text, portal.organization)
          : deterministicVerifyPortalNotice({
              url: item.link,
              category: portal.category,
              subcategory: portal.subcategory,
              organization: portal.organization,
              title: item.title,
              pageText: subPage.text,
            });
        if (verified) {
          await upsertVerifiedCandidate({
            verified,
            domain: domainFor(item.link) || 'pib.gov.in',
            today,
            byDedupeKey,
            byUrl,
            result,
          });
        }
      }
      return;
    }

    // Crawl newly linked recruitment / admission notices from official portal home/notices pages
    const noticeLinks = extractPortalNoticeLinks(page.finalUrl || portal.url, page.rawHtml);
    for (const noticeLink of noticeLinks.slice(0, 2)) {
      if (byUrl.has(noticeLink.url)) {
        result.skipped++;
        continue;
      }
      const subPage = await fetchOfficialPage(noticeLink.url, { maxAttempts: 1, timeoutMs: 4000 });
      if (!subPage.ok) continue;

      const verified = hasOpenAi
        ? await parseAndVerify(noticeLink.url, portal.category, subPage.text, portal.organization)
        : deterministicVerifyPortalNotice({
            url: noticeLink.url,
            category: portal.category,
            subcategory: portal.subcategory,
            organization: portal.organization,
            title: noticeLink.label,
            pageText: subPage.text,
          });

      if (verified) {
        await upsertVerifiedCandidate({
          verified,
          domain: domainFor(noticeLink.url) || 'official.gov.in',
          today,
          byDedupeKey,
          byUrl,
          result,
        });
      }
    }
  });

  // Phase 4 (Optional Bonus): If both SERPER_API_KEY and OPENAI_API_KEY are configured, run Serper site: searches too
  const serperKey = process.env.SERPER_API_KEY;
  if (serperKey && hasOpenAi && Date.now() - startedAt < DISCOVERY_BUDGET_MS) {
    const candidateLinks: Array<{ url: string; category: Category; domain: string }> = [];
    const seenUrls = new Set<string>();

    for (const job of SEARCH_JOBS.slice(0, 4)) {
      if (Date.now() - startedAt > DISCOVERY_BUDGET_MS * 0.95) break;
      const domains = OFFICIAL_DOMAINS[job.category] || [];
      const queries = domains.length ? chunkDomainClauses(domains, job.query).slice(0, 1) : [job.query];
      for (const q of queries) {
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

    await runPool(candidateLinks.slice(0, 8), CONCURRENCY, async (candidate) => {
      if (Date.now() - startedAt > DISCOVERY_BUDGET_MS) return;
      result.sourcesScanned++;
      const page = await fetchOfficialPage(candidate.url, { maxAttempts: 1, timeoutMs: 4500 });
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
        await upsertVerifiedCandidate({
          verified,
          domain: candidate.domain,
          today,
          byDedupeKey,
          byUrl,
          result,
        });
      } catch (error) {
        result.errors.push(`${candidate.url}: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
  }

  if (result.errors.length > 0 || result.failedSources.length > 0) {
    result.status = result.added > 0 || result.updated > 0 ? 'partial' : 'completed';
  }

  return result;
}

export async function runDiscoveryWithLock(triggerType: 'manual' | 'scheduled'): Promise<LockedDiscoveryResponse> {
  const client = db();
  const staleCutoff = new Date(Date.now() - LOCK_STALE_MS).toISOString();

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
      discovery.errors.length > 0 && discovery.added === 0 && discovery.updated === 0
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
