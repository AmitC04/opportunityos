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
  titleGroundedInPage,
  toIso,
  verifyOfficialAtsPosting,
  type VerifiedOpportunity,
} from './verification';

const DOMAIN_BATCH_SIZE = 8;
const CONCURRENCY = 4;
const DISCOVERY_BUDGET_MS = 35000;
const LOCK_STALE_MS = 3 * 60 * 1000;
const MAX_REFRESH_PER_RUN = 12;
const MAX_PRIMARY_PORTALS_PER_RUN = 18;
const MAX_SECONDARY_ATS_FEEDS_PER_RUN = 6;
const MAX_SECONDARY_NEW_PER_RUN = 3;

const PRIMARY_CATEGORIES = new Set<Category>([
  'government_job',
  'psu',
  'pg_entrance',
  'open_source',
  'fellowship',
  'research',
  'scholarship',
]);

export function isPrimaryCategory(category: Category): boolean {
  return PRIMARY_CATEGORIES.has(category);
}

/**
 * Selects a balanced slice across primary categories so Govt Jobs, GSoC-like Open Source,
 * PG Entrance Exams, PSUs, and Research portals are represented on every scan.
 */
function selectBalancedPrimaryFeeds<T extends { category: Category }>(feeds: T[], limit: number, rotationSeed: number): T[] {
  const rotated = [
    ...feeds.slice(rotationSeed % Math.max(1, feeds.length)),
    ...feeds.slice(0, rotationSeed % Math.max(1, feeds.length)),
  ];
  const buckets = new Map<Category, T[]>();
  for (const item of rotated) {
    const list = buckets.get(item.category) || [];
    list.push(item);
    buckets.set(item.category, list);
  }
  const picked: T[] = [];
  const order: Category[] = ['government_job', 'open_source', 'pg_entrance', 'psu', 'fellowship', 'research', 'scholarship'];
  while (picked.length < limit) {
    let addedInRound = false;
    for (const cat of order) {
      if (picked.length >= limit) break;
      const q = buckets.get(cat);
      if (q && q.length > 0) {
        const next = q.shift();
        if (next) {
          picked.push(next);
          addedInRound = true;
        }
      }
    }
    if (!addedInRound) break;
  }
  return picked;
}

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
    if (existing.archived) {
      result.skipped++;
      return;
    }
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

async function fetchAtsFeedCandidates(feed: AtsCareerFeed, maxCandidates = 1): Promise<VerifiedOpportunity[]> {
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
      if (verifiedList.length >= maxCandidates) break;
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

export function verifyGsocProgramPayload(json: Record<string, unknown>, apiUrl: string): VerifiedOpportunity | null {
  const slug = String(json.slug || json.name || '2027').trim();
  const yearMatch = slug.match(/202\d/);
  const cycleYear = yearMatch ? yearMatch[0] : '2027';
  const milestones = Array.isArray(json.milestones) ? (json.milestones as Array<Record<string, unknown>>) : [];
  if (!milestones.length) return null;

  const findMilestoneDate = (name: string): string | null => {
    const found = milestones.find((m) => String(m.name || '') === name && typeof m.datetime === 'string');
    if (!found || typeof found.datetime !== 'string') return null;
    const parsed = new Date(found.datetime);
    if (Number.isNaN(parsed.getTime())) return toIso(found.datetime.slice(0, 10));
    return todayInIST(parsed);
  };

  const openDate = findMilestoneDate('contributor_proposals_open');
  const deadline = findMilestoneDate('proposal_deadline');
  const startDate = findMilestoneDate('project_work_start');
  const endDate = findMilestoneDate('program_end');
  if (!openDate && !deadline) return null;

  const today = todayInIST();
  const status = deadline && deadline < today ? 'closed' : 'verified';

  return {
    title: `Google Summer of Code (GSoC) ${cycleYear}`,
    category: 'open_source',
    subcategory: 'Global Open Source Fellowship',
    organization: 'Google Open Source',
    cycle_year: cycleYear,
    summary: `Official GSoC ${cycleYear} contributor timeline synced from summerofcode.withgoogle.com (${String(json.phase || 'active')}).`,
    eligibility_summary: 'Open to 18+ students and beginner open-source contributors worldwide (B.Tech ECE 2027 eligible).',
    eligibility_criteria: '18+ age, eligible open-source beginner/student contributors worldwide.',
    branch_eligibility: 'All branches (CS / ECE / Embedded / AI-ML / Open Source)',
    graduation_year_eligibility: '2027 batch & all eligible open-source contributors',
    location_mode: 'Remote / Worldwide',
    physical_test_required: false,
    source_url: 'https://developers.google.com/open-source/gsoc/timeline',
    official_notification_url: 'https://developers.google.com/open-source/gsoc/timeline',
    official_application_url: 'https://summerofcode.withgoogle.com/',
    application_open_date: openDate,
    application_deadline: deadline,
    exam_date: null,
    result_date: findMilestoneDate('project_announce_public'),
    programme_start_date: startDate,
    programme_end_date: endDate,
    date_notes: `Verified via Google Summer of Code ${cycleYear} API (${apiUrl})`,
    date_status: openDate && deadline ? 'confirmed' : 'tentative',
    dates_verified: true,
    verification_status: status,
    confidence: 0.98,
    profile_fit_verified: true,
    compensation: 'Stipend paid in USD milestones (country-tiered)',
    evidence: [
      {
        field: 'gsoc_official_api',
        quote: `GSoC ${cycleYear}: contributor_proposals_open=${openDate || 'TBD'}, proposal_deadline=${deadline || 'TBD'}`,
      },
    ],
  };
}

async function fetchGsocApiCandidate(apiUrl: string): Promise<VerifiedOpportunity | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(apiUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const json = (await response.json()) as Record<string, unknown>;
    return verifyGsocProgramPayload(json, apiUrl);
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

export function shouldApplyKeylessDateUpdate(
  row: Pick<Opportunity, 'title' | 'cycle_year' | 'application_deadline' | 'verification_status'>,
  extracted: { deadline: string | null; isTentative: boolean; evidenceQuote: string | null },
  pageText: string,
  today: string
): boolean {
  if (!extracted.deadline || extracted.deadline === row.application_deadline || extracted.isTentative) {
    return false;
  }
  // Never overwrite awaiting_notification with an already-expired prior notice date
  if (row.verification_status === 'awaiting_notification' && extracted.deadline < today) {
    return false;
  }
  const ev = extracted.evidenceQuote || '';
  // Require date evidence sentence to explicitly reference this exact opportunity title so general recruitment listings never cross-contaminate
  if (!titleGroundedInPage(row.title, ev)) {
    return false;
  }
  // Guard 2027 cycle records against outdated 2025/2026 notices still visible on the portal
  if (/2027/.test(`${row.title} ${row.cycle_year}`) && /\b2025\b|\b2026\b/.test(ev) && !/\b2027\b/.test(ev) && row.verification_status === 'awaiting_notification') {
    return false;
  }
  if (!titleGroundedInPage(row.title, pageText.slice(0, 12000))) {
    return false;
  }
  return true;
}

export function extractPortalNoticeLinks(
  baseUrl: string,
  rawHtml: string
): Array<{ url: string; label: string; context: string }> {
  const links: Array<{ url: string; label: string; context: string }> = [];
  const seen = new Set<string>();
  const bodyOnly = rawHtml
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<header[\s\S]*?<\/header>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ');
  const anchorRegex = /<a\s+[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;

  while ((match = anchorRegex.exec(bodyOnly)) !== null && links.length < 8) {
    const href = match[1].trim();
    const label = match[2]
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^view\s*exam\s*details\s*/i, '')
      .replace(/\s*read\s*more$/i, '')
      .trim();
    if (!href || href === '#' || href.startsWith('#') || href.startsWith('javascript:') || label.length < 16) continue;
    if (
      /^(apply\s*online|read\s*more|exam\s*centers?|recruitment\s*calendar|home|click\s*here|view\s*all|status\s*of\s*recruitment\s*cases|online\s*recruitment\s*application)/i.test(
        label
      ) ||
      /\b(rejected\s*applications?|selection\s*panel|provisional\s*panel|shortlisted|waitlist|merit\s*list|final\s*result|interview\s*schedule|events?\s*calendar|exam\s*calendar|stay\s*updated|no\s*candidates\s*are\s*qualified|admit\s*card|answer\s*key|objections?|declaration\s*of\s*result|cut-off|marks\s*information|ldce|limited\s*departmental|departmental\s*competitive)\b/i.test(
        label
      )
    ) {
      continue;
    }
    if (
      !/\b(recruitment|notification|advertisement|advt|admission|fellowship|mentorship|scholarship|internship|summer|winter|2027|2026|exam(?:ination)?|schedule|calendar|timeline|gsoc|gate|jam|cuet|upsc|ssc|ibps)\b/i.test(
        label
      )
    ) {
      continue;
    }

    try {
      const resolved = cleanTrackingUrl(new URL(href, baseUrl).toString());
      if (!domainFor(resolved) || seen.has(resolved)) continue;
      seen.add(resolved);
      const startCtx = Math.max(0, (match.index ?? 0) - 220);
      const endCtx = Math.min(bodyOnly.length, (match.index ?? 0) + match[0].length + 280);
      const context = bodyOnly
        .slice(startCtx, endCtx)
        .replace(/^[^<]*>/, ' ')
        .replace(/<[^>]*$/, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      links.push({ url: resolved, label, context });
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

  // Load all records (including archived) for deduplication so archived noise is never re-added
  const { data: existingData, error: existingErr } = await client
    .from('opportunities')
    .select(
      'id, dedupe_key, title, category, subcategory, organization, cycle_year, source_url, official_notification_url, application_open_date, application_deadline, exam_date, result_date, date_status, verification_status, user_status, reminder_state, last_verified_at, archived'
    )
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

  // Phase 1: Monitor existing open/tentative records (Primary categories first: Govt, PSU, PG Entrance, Open Source)
  const openRows = existingRows.filter((row) => !row.archived && row.verification_status !== 'closed');
  openRows.sort((a, b) => {
    const pa = isPrimaryCategory(a.category) ? 0 : 1;
    const pb = isPrimaryCategory(b.category) ? 0 : 1;
    if (pa !== pb) return pa - pb;
    return (a.last_verified_at || '').localeCompare(b.last_verified_at || '');
  });
  const refreshPool = openRows.slice(0, Math.min(openRows.length, 36));
  const rotationOffset = refreshPool.length ? (new Date().getUTCDate() * 24 + new Date().getUTCHours()) % refreshPool.length : 0;
  const candidatesToRefresh = [
    ...refreshPool.slice(rotationOffset),
    ...refreshPool.slice(0, rotationOffset),
  ].slice(0, MAX_REFRESH_PER_RUN);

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

    const page = await fetchOfficialPage(entry.url, { maxAttempts: 1, timeoutMs: 6500 });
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
        // Keyless deterministic date verification on live fetched HTML (strictly grounded per opportunity)
        const extracted = extractDatesFromText(page.text);
        if (shouldApplyKeylessDateUpdate(row, extracted, page.text, today) && extracted.deadline) {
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
              date_status: 'confirmed',
              dates_verified: true,
              verification_status: extracted.deadline < today ? 'closed' : 'verified',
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

  // Phase 2 (PRIMARY): Official Govt Jobs, PSUs, GSoC-like Open Source Programs, PG Entrance, Research & Scholarships
  const dayRotation = new Date().getUTCDate() * 24 + new Date().getUTCHours();
  const alwaysRunFeeds = OFFICIAL_PORTAL_FEEDS.filter((f) => f.kind === 'gsoc_api');
  const htmlAndRssFeeds = selectBalancedPrimaryFeeds(
    OFFICIAL_PORTAL_FEEDS.filter((f) => f.kind !== 'gsoc_api'),
    MAX_PRIMARY_PORTALS_PER_RUN,
    dayRotation
  );
  const primaryPortalsToScan = [...alwaysRunFeeds, ...htmlAndRssFeeds];

  await runPool(primaryPortalsToScan, CONCURRENCY, async (portal) => {
    if (Date.now() - startedAt > DISCOVERY_BUDGET_MS * 0.72) return;
    result.sourcesScanned++;

    if (portal.kind === 'gsoc_api') {
      try {
        const verified = await fetchGsocApiCandidate(portal.url);
        if (verified) {
          await upsertVerifiedCandidate({
            verified,
            domain: 'developers.google.com',
            today,
            byDedupeKey,
            byUrl,
            result,
          });
        }
      } catch (error) {
        result.failedSources.push(`${portal.url} (${error instanceof Error ? error.message : String(error)})`);
      }
      return;
    }

    const page = await fetchOfficialPage(portal.url, { maxAttempts: 1, timeoutMs: 6500 });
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

    // Crawl newly linked recruitment / admission notices & PDFs with HTML table/row context
    const noticeLinks = extractPortalNoticeLinks(page.finalUrl || portal.url, page.rawHtml);
    for (const noticeLink of noticeLinks.slice(0, 4)) {
      if (byUrl.has(noticeLink.url)) {
        result.skipped++;
        continue;
      }
      const subPage = await fetchOfficialPage(noticeLink.url, { maxAttempts: 1, timeoutMs: 5000 });
      if (!subPage.ok) continue;

      const combinedForVerify = `${noticeLink.context}\n${subPage.text}`.trim();
      const verified = hasOpenAi
        ? await parseAndVerify(noticeLink.url, portal.category, combinedForVerify, portal.organization)
        : deterministicVerifyPortalNotice({
            url: noticeLink.url,
            category: portal.category,
            subcategory: portal.subcategory,
            organization: portal.organization,
            title: noticeLink.label,
            pageText: subPage.text,
            contextText: noticeLink.context,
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

  // Phase 3 (SECONDARY): Private Tech Jobs & Internships from verified company ATS boards (strictly throttled)
  const secondaryFeeds = [
    ...ATS_CAREER_FEEDS.slice(dayRotation % ATS_CAREER_FEEDS.length),
    ...ATS_CAREER_FEEDS.slice(0, dayRotation % ATS_CAREER_FEEDS.length),
  ].slice(0, MAX_SECONDARY_ATS_FEEDS_PER_RUN);
  let secondaryAddedCount = 0;

  await runPool(secondaryFeeds, CONCURRENCY, async (feed) => {
    if (secondaryAddedCount >= MAX_SECONDARY_NEW_PER_RUN || Date.now() - startedAt > DISCOVERY_BUDGET_MS * 0.88) return;
    result.sourcesScanned++;
    try {
      const candidates = await fetchAtsFeedCandidates(feed, 1);
      for (const verified of candidates) {
        if (secondaryAddedCount >= MAX_SECONDARY_NEW_PER_RUN) break;
        const addedBefore = result.added;
        await upsertVerifiedCandidate({
          verified,
          domain: feed.officialHomeDomain,
          today,
          byDedupeKey,
          byUrl,
          result,
        });
        if (result.added > addedBefore) secondaryAddedCount++;
      }
    } catch (error) {
      result.failedSources.push(`${feed.organization} Careers (${error instanceof Error ? error.message : String(error)})`);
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
