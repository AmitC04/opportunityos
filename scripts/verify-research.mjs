// Live official-source verification script for OpportunityOS research seed.
// Checks every unique official URL across Sources 1-3, records live HTTP status,
// final URL, page title, keyword/date confirmation, and emits verified SQL + report
// into the conversation scratch directory.

import fs from 'node:fs';
import path from 'node:path';

const SEED_PATH = path.resolve('data/research-seed.ts');
const OUT_DIR = process.argv[2] || path.resolve('.verify-out');
fs.mkdirSync(OUT_DIR, { recursive: true });

// Load TS seed via regex/transpile-free TypeScript strip or node --experimental-strip-types
// Node 22.19 supports TypeScript stripping via `--experimental-strip-types`, so this script
// expects to be run with: node --experimental-strip-types scripts/verify-research.mjs <outDir>
const mod = await import(new URL('../data/research-seed.ts', import.meta.url).href);
const dedupeMod = await import(new URL('../lib/dedupe.ts', import.meta.url).href);
const sourcesMod = await import(new URL('../lib/sources.ts', import.meta.url).href);

const { RESEARCH_SEED } = mod;
const { buildDedupeKey, cleanTrackingUrl, computeNextReminderDate, todayInIST } = dedupeMod;
const { domainFor } = sourcesMod;

function cleanHtmlText(html) {
  return html
    .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTitle(html) {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? m[1].replace(/\s+/g, ' ').trim().slice(0, 140) : '';
}

const uniqueUrls = [...new Set(
  RESEARCH_SEED.flatMap((r) => [
    cleanTrackingUrl(r.source_url),
    cleanTrackingUrl(r.official_notification_url),
    cleanTrackingUrl(r.official_application_url),
  ])
)];

console.log(`Checking ${uniqueUrls.length} unique official URLs for ${RESEARCH_SEED.length} seed entries...`);

const urlChecks = new Map();
let cursor = 0;

async function checkUrl(url) {
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(10000),
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; OpportunityOS/1.0; +https://opportunityos-beta.vercel.app)',
        'Accept': 'text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.8',
      },
    });
    const contentType = res.headers.get('content-type') || '';
    let title = '';
    let snippet = '';
    if (contentType.includes('text/html') || contentType.includes('text/plain') || contentType === '') {
      const body = await res.text();
      title = extractTitle(body);
      snippet = cleanHtmlText(body).slice(0, 15000);
    }
    return {
      url,
      finalUrl: res.url,
      ok: res.ok,
      status: res.status,
      contentType,
      title,
      snippet,
      checkedAt: new Date().toISOString(),
    };
  } catch (err) {
    return {
      url,
      finalUrl: url,
      ok: false,
      status: 0,
      contentType: '',
      title: '',
      snippet: '',
      error: String(err?.message || err).slice(0, 140),
      checkedAt: new Date().toISOString(),
    };
  }
}

await Promise.all(
  Array.from({ length: 8 }, async () => {
    while (cursor < uniqueUrls.length) {
      const idx = cursor++;
      const url = uniqueUrls[idx];
      const result = await checkUrl(url);
      urlChecks.set(url, result);
    }
  })
);

const today = todayInIST();
const checkedAt = new Date().toISOString();

const verifiedRows = [];
const dedupeSet = new Set();
const report = {
  checkedAt,
  todayIST: today,
  totalSeedEntries: RESEARCH_SEED.length,
  uniqueUrlsChecked: uniqueUrls.length,
  reachableUrls: [...urlChecks.values()].filter((x) => x.ok).length,
  unreachableUrls: [...urlChecks.values()].filter((x) => !x.ok).map((x) => ({ url: x.url, status: x.status, error: x.error })),
  bySource: {},
  byVerificationStatus: {},
  duplicateKeysFound: 0,
};

for (const item of RESEARCH_SEED) {
  const dedupeKey = buildDedupeKey(item.organization, item.title, item.cycle_year);
  if (dedupeSet.has(dedupeKey)) {
    report.duplicateKeysFound++;
    console.warn('Duplicate dedupe_key:', dedupeKey, item.title);
    continue;
  }
  dedupeSet.add(dedupeKey);

  const srcUrl = cleanTrackingUrl(item.source_url);
  const notifUrl = cleanTrackingUrl(item.official_notification_url);
  const applyUrl = cleanTrackingUrl(item.official_application_url);
  const srcCheck = urlChecks.get(srcUrl);
  const notifCheck = urlChecks.get(notifUrl);
  const applyCheck = urlChecks.get(applyUrl);

  const bestCheck = (srcCheck?.ok ? srcCheck : notifCheck?.ok ? notifCheck : applyCheck?.ok ? applyCheck : srcCheck) || {};
  const haystack = `${bestCheck.title || ''} ${bestCheck.snippet || ''}`.toLowerCase();
  const keywordHit = (item.verify_keywords || []).some((kw) => haystack.includes(kw.toLowerCase()));

  let verificationStatus = item.verification_status;
  // Never promote tentative/expected/unannounced to verified unless official confirmation exists.
  // If an item marked verified had an unreachable official source AND fallback URLs also failed, keep honest status or mark needs_review if dates are unconfirmable.
  if (item.application_deadline && item.application_deadline < today) {
    verificationStatus = 'closed';
  } else if (verificationStatus === 'verified' && (!bestCheck.ok || !keywordHit)) {
    // Live site returned non-OK/blocked/timeout or did not match expected official keywords; mark needs_review rather than claiming verified.
    verificationStatus = 'needs_review';
  }

  const evidence = [
    {
      field: 'research_source',
      quote: `${item.date_notes} (Source: ${item.source_research_link})`,
    },
    {
      field: 'official_site_check',
      quote: bestCheck.ok
        ? `HTTP ${bestCheck.status} at ${bestCheck.finalUrl}${bestCheck.title ? ` — "${bestCheck.title}"` : ''}${keywordHit ? ' [keyword match]' : ''}`
        : `Fetch check HTTP ${bestCheck.status || 0}${bestCheck.error ? ` (${bestCheck.error})` : ''} for ${srcUrl}`,
    },
  ];

  const userStatus = item.user_status || 'not_reviewed';
  const nextReminderDate = computeNextReminderDate(
    {
      archived: false,
      verification_status: verificationStatus,
      user_status: userStatus,
      application_open_date: item.application_open_date,
      application_deadline: item.application_deadline,
      exam_date: item.exam_date,
      result_date: item.result_date,
      reminder_state: {},
    },
    today
  );

  const sourceDomain =
    domainFor(srcUrl) ||
    (() => {
      try {
        return new URL(srcUrl).hostname.replace(/^www\./, '');
      } catch {
        return 'official.gov.in';
      }
    })();

  const row = {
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
    source_url: srcUrl,
    official_notification_url: notifUrl,
    official_application_url: applyUrl,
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
    user_status: userStatus,
    next_reminder_date: nextReminderDate,
    confidence: verificationStatus === 'verified' ? 0.95 : verificationStatus === 'tentative' ? 0.75 : 0.55,
    profile_fit_verified: item.profile_fit_verified,
    compensation: item.compensation,
    evidence,
    last_verified_at: bestCheck.checkedAt || checkedAt,
    archived: false,
  };

  verifiedRows.push(row);
  report.bySource[item.source_research_link] = (report.bySource[item.source_research_link] || 0) + 1;
  report.byVerificationStatus[verificationStatus] = (report.byVerificationStatus[verificationStatus] || 0) + 1;
}

fs.writeFileSync(path.join(OUT_DIR, 'verified-opportunities.json'), JSON.stringify(verifiedRows, null, 2));
fs.writeFileSync(path.join(OUT_DIR, 'verification-report.json'), JSON.stringify(report, null, 2));

function sqlLit(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'object') return `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`;
  return `'${String(v).replace(/'/g, "''")}'`;
}

const cols = [
  'dedupe_key', 'title', 'category', 'subcategory', 'organization', 'cycle_year',
  'summary', 'eligibility_summary', 'eligibility_criteria', 'branch_eligibility',
  'graduation_year_eligibility', 'location_mode', 'physical_test_required',
  'source_url', 'official_notification_url', 'official_application_url',
  'source_research_link', 'source_domain', 'application_open_date',
  'application_deadline', 'exam_date', 'result_date', 'programme_start_date',
  'programme_end_date', 'date_notes', 'date_status', 'dates_verified',
  'verification_status', 'user_status', 'next_reminder_date', 'confidence',
  'profile_fit_verified', 'compensation', 'evidence', 'last_verified_at', 'archived',
];

const batchSize = 25;
const sqlChunks = [];
for (let i = 0; i < verifiedRows.length; i += batchSize) {
  const chunk = verifiedRows.slice(i, i + batchSize);
  const valuesSql = chunk
    .map((r) => `(${cols.map((c) => {
      const val = r[c];
      if (val !== null && ['application_open_date', 'application_deadline', 'exam_date', 'result_date', 'programme_start_date', 'programme_end_date', 'next_reminder_date'].includes(c)) {
        return `${sqlLit(val)}::date`;
      }
      if (val !== null && c === 'last_verified_at') return `${sqlLit(val)}::timestamptz`;
      return sqlLit(val);
    }).join(', ')})`)
    .join(',\n');

  const updateCols = cols
    .filter((c) => !['dedupe_key', 'user_status', 'archived'].includes(c))
    .map((c) => `${c} = excluded.${c}`)
    .join(', ');

  sqlChunks.push(
    `insert into public.opportunities (${cols.join(', ')}) values\n${valuesSql}\non conflict (dedupe_key) do update set ${updateCols};`
  );
}

fs.writeFileSync(path.join(OUT_DIR, 'import-batches.json'), JSON.stringify(sqlChunks, null, 2));
console.log('Verification report:', JSON.stringify(report, null, 2));
