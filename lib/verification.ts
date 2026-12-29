import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import zlib from 'node:zlib';
import OpenAI from 'openai';
import { cleanTrackingUrl, todayInIST } from './dedupe';
import { CANDIDATE_PROFILE, type Category, type DateStatus, type VerificationStatus } from './types';

export type PageFetchResult = {
  ok: boolean;
  status: number;
  url: string;
  finalUrl: string;
  title: string;
  text: string;
  rawHtml: string;
  contentType: string;
  error?: string;
};

export type VerifiedOpportunity = {
  title: string;
  category: Category;
  subcategory: string | null;
  organization: string;
  cycle_year: string;
  summary: string;
  eligibility_summary: string;
  eligibility_criteria: string;
  branch_eligibility: string;
  graduation_year_eligibility: string;
  location_mode: string;
  physical_test_required: boolean;
  source_url: string;
  official_notification_url: string;
  official_application_url: string;
  application_open_date: string | null;
  application_deadline: string | null;
  exam_date: string | null;
  result_date: string | null;
  programme_start_date: string | null;
  programme_end_date: string | null;
  date_notes: string;
  date_status: DateStatus;
  dates_verified: boolean;
  verification_status: VerificationStatus;
  confidence: number;
  profile_fit_verified: boolean;
  compensation: string | null;
  evidence: Array<{ field: string; quote: string }>;
};

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

const MONTHS: Record<string, string> = {
  jan: '01', january: '01',
  feb: '02', february: '02',
  mar: '03', march: '03',
  apr: '04', april: '04',
  may: '05',
  jun: '06', june: '06',
  jul: '07', july: '07',
  aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  oct: '10', october: '10',
  nov: '11', november: '11',
  dec: '12', december: '12',
};

export function toIso(value?: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  const match = trimmed.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (!match) return null;
  const iso = match[1];
  const parsed = Date.parse(`${iso}T00:00:00Z`);
  return Number.isNaN(parsed) ? null : iso;
}

export function normalizeHumanDateToIso(raw: string): string | null {
  const isoDirect = toIso(raw);
  if (isoDirect) return isoDirect;

  const cleaned = raw.replace(/\b(\d{1,2})\s*(?:st|nd|rd|th)\b/gi, '$1').replace(/\s+/g, ' ').trim();

  // DD Mon YYYY or DD Month YYYY (e.g., 12 Jan 2027, 10th November 2026)
  const dmyWord = cleaned.match(/\b(\d{1,2})\s+([A-Za-z]{3,9})[,\s]+(202[6-9])\b/);
  if (dmyWord) {
    const mon = MONTHS[dmyWord[2].toLowerCase()];
    const day = Number(dmyWord[1]);
    if (mon && day >= 1 && day <= 31) {
      return toIso(`${dmyWord[3]}-${mon}-${String(day).padStart(2, '0')}`);
    }
  }

  // Month DD, YYYY (e.g., March 15, 2027)
  const mdyWord = cleaned.match(/\b([A-Za-z]{3,9})\s+(\d{1,2})[,\s]+(202[6-9])\b/);
  if (mdyWord) {
    const mon = MONTHS[mdyWord[1].toLowerCase()];
    const day = Number(mdyWord[2]);
    if (mon && day >= 1 && day <= 31) {
      return toIso(`${mdyWord[3]}-${mon}-${String(day).padStart(2, '0')}`);
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
  const dmyNum = cleaned.match(/\b(\d{1,2})[\/.-](\d{1,2})[\/.-](202[6-9])\b/);
  if (dmyNum) {
    const day = Number(dmyNum[1]);
    const month = Number(dmyNum[2]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return toIso(`${dmyNum[3]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`);
    }
  }

  return null;
}

export function stripHtmlToText(html: string): { title: string; text: string } {
  const unescaped = html
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&');

  const titleMatch = unescaped.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = (titleMatch?.[1] || '')
    .replace(/&ndash;/g, '–')
    .replace(/&mdash;/g, '—')
    .replace(/\s+/g, ' ')
    .trim();

  const text = unescaped
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return { title, text };
}

export function titleGroundedInPage(title: string, pageText: string): boolean {
  const normalizedPage = pageText.toLowerCase();
  if (!normalizedPage) return false;
  const stopWords = new Set(['2026', '2027', '2028', 'exam', 'india', 'recruitment', 'program', 'programme', 'cycle']);
  const tokens = title
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3 && !stopWords.has(token));

  if (!tokens.length) return true;
  const hits = tokens.filter((token) => normalizedPage.includes(token));
  return hits.length >= Math.min(2, tokens.length);
}

export function quoteIsEvidence(quote: string, pageText: string): boolean {
  const cleanQuote = quote.replace(/\s+/g, ' ').trim().toLowerCase();
  const cleanPage = pageText.replace(/\s+/g, ' ').trim().toLowerCase();
  if (!cleanQuote || cleanQuote.length < 10 || !cleanPage) return false;
  if (cleanPage.includes(cleanQuote)) return true;

  const words = cleanQuote.split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
  if (words.length < 3) return false;
  const matched = words.filter((w) => cleanPage.includes(w));
  return matched.length >= Math.ceil(words.length * 0.75);
}

export function requiresPhysicalEnduranceTest(text: string): boolean {
  const lower = text.toLowerCase();
  const explicitExclusion =
    /(no|without|exempt\s+from|non-)\s*(physical\s*(efficiency|endurance|standard)|pet\b|running\s*test)/i.test(lower);
  if (explicitExclusion) return false;

  const hasPhysicalKeyword =
    /\b(physical\s*efficiency\s*test|physical\s*endurance\s*test|pet\s*\/\s*pst|running\s*test|1600\s*m\s*run|5\s*km\s*run|high\s*jump|long\s*jump|shot\s*put|race\s*test)\b/i.test(
      lower
    );
  const separateCivilOption =
    /(opt\s*out\s*of\s*dsp|non-uniformed|choose\s*non-uniformed|avoid\s*uniformed)/i.test(lower);
  return hasPhysicalKeyword && !separateCivilOption;
}

export function compensationBelowTarget(
  category: Category,
  compensation?: string | null,
  summary?: string | null
): boolean {
  const combined = `${compensation || ''} ${summary || ''}`.toLowerCase();
  if (!combined.trim()) return false;

  if (
    category === 'government_job' ||
    category === 'psu' ||
    category === 'pg_entrance' ||
    category === 'scholarship' ||
    category === 'research'
  ) {
    return false;
  }

  if (category === 'full_time') {
    const lpaMatch = combined.match(/(\d+(?:\.\d+)?)\s*(?:lpa|lakhs?\s*(?:per\s*annum|p\.?a\.?))/i);
    if (lpaMatch) {
      const value = Number.parseFloat(lpaMatch[1]);
      if (Number.isFinite(value) && value < CANDIDATE_PROFILE.minFullTimeLpa) return true;
    }
    const monthlyMatch = combined.match(/(?:rs\.?|inr|₹)\s*(\d[\d,]{3,})(?:\s*\/\s*mo|\s*per\s*month|\s*pm)/i);
    if (monthlyMatch) {
      const monthly = Number.parseFloat(monthlyMatch[1].replace(/,/g, ''));
      if (Number.isFinite(monthly) && monthly * 12 < CANDIDATE_PROFILE.minFullTimeLpa * 100000) return true;
    }
  }

  if (category === 'internship') {
    if (/\bunpaid\b/i.test(combined)) return true;
    const kMatch = combined.match(/(\d+(?:\.\d+)?)\s*k\s*(?:\/?\s*m|per\s*month)/i);
    if (kMatch) {
      const monthly = Number.parseFloat(kMatch[1]) * 1000;
      if (Number.isFinite(monthly) && monthly < CANDIDATE_PROFILE.minInternshipMonthlyInr) return true;
    }
    const inrMatch = combined.match(/(?:rs\.?|inr|₹)\s*(\d[\d,]{3,})(?:\s*\/\s*(?:mo|month)|\s*per\s*month|\s*pm)?/i);
    if (inrMatch) {
      const monthly = Number.parseFloat(inrMatch[1].replace(/,/g, ''));
      if (Number.isFinite(monthly) && monthly > 0 && monthly < CANDIDATE_PROFILE.minInternshipMonthlyInr) return true;
    }
  }

  return false;
}

export function isEligibleIndiaOrRemoteLocation(rawLocation: string): boolean {
  const lower = (rawLocation || '').trim().toLowerCase();
  if (!lower) return false;
  if (
    /(india|\bind\b|bengaluru|bangalore|chennai|hyderabad|pune|mumbai|delhi|noida|gurgaon|gurugram|kolkata|mohali|kochi|ahmedabad|worldwide|anywhere|global|remote\s*[-–,]?\s*india|india\s*[-–,]?\s*remote)/i.test(
      lower
    )
  ) {
    return true;
  }
  return /^remote$/i.test(lower);
}

export function verifyOfficialAtsPosting(params: {
  organization: string;
  title: string;
  location: string;
  descriptionText: string;
  applyUrl: string;
  officialHomeDomain: string;
}): VerifiedOpportunity | null {
  const title = params.title.trim();
  const loc = params.location.trim();
  const desc = params.descriptionText.replace(/\s+/g, ' ').trim();

  if (!title || !isEligibleIndiaOrRemoteLocation(loc)) return null;

  // Reject non-engineering, sales, marketing, UX/market research, operations, or senior roles
  const lowerTitle = title.toLowerCase();
  if (
    /\b(sales|marketing|recruiter|talent|account\s*executive|customer\s*success|support|operations|legal|finance|hr|people\s*partner|product\s*management|product\s*research|market\s*research|ux\s*research|user\s*research|strategy\s+and\s+analytics|business\s*partner|solution\s*sales|account\s*manager|solutions\s*architect|field\s*engineer|escalation)\b/i.test(
      lowerTitle
    )
  ) {
    return null;
  }
  if (
    /\b(staff|principal|director|vp|vice\s*president|head\s*of|lead|senior|sr\.?|manager|architect|ii\b|iii\b|iv\b|2\b|3\b|4\b)\b/i.test(
      lowerTitle
    ) &&
    !/\b(intern|internship|trainee|apprentice|fresher|graduate|university\s*grad)\b/i.test(lowerTitle)
  ) {
    return null;
  }

  // Must match candidate's technical / career interest keywords
  if (
    !/\b(intern|internship|graduate|university|fresher|trainee|apprentice|software|developer|sde|full[- ]?stack|backend|frontend|ai\b|ml\b|machine\s*learning|data\s*scientist|data\s*analyst|research|embedded|firmware|hardware|electronics|vlsi|security\s*engineer|systems?\s*engineer|cloud\s*engineer|devops)\b/i.test(
      lowerTitle
    )
  ) {
    return null;
  }

  // Experience gate: reject roles demanding 2+ years unless explicitly intern/graduate/student
  const isIntern = /\b(intern|internship|winter\s*intern|summer\s*intern|co-op|apprentice)\b/i.test(lowerTitle);
  const isNewGrad = /\b(graduate|new\s*grad|university\s*grad|fresher|2027|trainee)\b/i.test(
    `${lowerTitle} ${desc.slice(0, 1200)}`
  );
  const expMatch =
    desc.match(/\b([2-9]|1\d)\s*\+?\s*(?:to\s*\d+\s*)?(?:years?|yrs?)\s+(?:of\s+)?(?:relevant\s+|industry\s+|software\s+|work\s+|professional\s+)?experience\b/i) ||
    desc.match(/(?:minimum|at\s+least)\s+([2-9]|1\d)\s*\+?\s*(?:years?|yrs?)/i);

  if (expMatch && !isIntern) {
    return null;
  }

  // Branch relevance check: check if ECE/EE/CS/all-engineering is compatible
  const eceMention = /\b(ece|electronics|communication|electrical|embedded|firmware|hardware|vlsi|computer\s*science|all\s*branches|b\.?tech|b\.?e\.?|engineering)\b/i.test(
    desc
  );
  const csOnlyStrict = /\b(only\s*computer\s*science|cs\s*majors\s*only|strictly\s*cse)\b/i.test(desc);
  if (csOnlyStrict && !eceMention) return null;

  const category: Category = isIntern
    ? 'internship'
    : /\bresearch\b/i.test(lowerTitle) && !/\bsoftware\b/i.test(lowerTitle)
      ? 'research'
      : 'full_time';

  const compensationMatch = desc.match(/(?:₹|rs\.?|inr)\s*\d[\d,]*(?:\s*[-–]\s*(?:₹|rs\.?|inr)?\s*\d[\d,]*)?\s*(?:lpa|lakhs?|\/?\s*mo(?:nth)?|per\s*month|per\s*annum)/i);
  const compensation = compensationMatch ? compensationMatch[0] : null;
  if (compensationBelowTarget(category, compensation, desc.slice(0, 1500))) {
    return null;
  }

  if (requiresPhysicalEnduranceTest(desc)) return null;

  const extracted = extractDatesFromText(desc);
  const cleanUrl = cleanTrackingUrl(params.applyUrl);
  const snippet = desc.slice(0, 220);

  return {
    title,
    category,
    subcategory: isIntern
      ? 'Technical / SDE / AI-ML Internship'
      : /\b(embedded|hardware|firmware|vlsi|electronics)\b/i.test(lowerTitle)
        ? 'ECE / Embedded & Systems'
        : /\b(ai|ml|data|research)\b/i.test(lowerTitle)
          ? 'AI / ML / Data / Research'
          : 'Software Engineering (SDE / Full Stack)',
    organization: params.organization,
    cycle_year: '2027',
    summary: `Live role on official ${params.organization} career board (${loc}). ${desc.slice(0, 180)}...`,
    eligibility_summary: isIntern
      ? 'University student / 2027 batch eligible; confirm degree timeline on posting.'
      : isNewGrad
        ? 'Entry-level / Graduate technical role (0–1 yr); B.Tech ECE candidates with CS/ECE fundamentals eligible.'
        : 'Entry-level engineering opening (no 2+ yr requirement stated); verify degree/graduation timeline on portal.',
    eligibility_criteria: `${isIntern ? 'Internship' : 'Full-time'} role at ${params.organization} (${loc}).`,
    branch_eligibility: eceMention
      ? 'B.Tech ECE / CS / Engineering eligible'
      : 'Verify branch requirements on posting (SDE/AI-ML/Systems track)',
    graduation_year_eligibility: isIntern || isNewGrad ? '2027 batch / Final-year fit' : 'Check official posting cutoff',
    location_mode: loc,
    physical_test_required: false,
    source_url: cleanUrl,
    official_notification_url: cleanUrl,
    official_application_url: cleanUrl,
    application_open_date: extracted.openDate,
    application_deadline: extracted.deadline,
    exam_date: null,
    result_date: null,
    programme_start_date: null,
    programme_end_date: null,
    date_notes: extracted.deadline
      ? `Official board lists deadline ${extracted.deadline}`
      : `Verified live on official ${params.organization} board (rolling intake)`,
    date_status: extracted.deadline ? 'confirmed' : 'unannounced',
    dates_verified: Boolean(extracted.deadline),
    verification_status:
      extracted.deadline && extracted.deadline < todayInIST() ? 'closed' : 'verified',
    confidence: 0.9,
    profile_fit_verified: true,
    compensation,
    evidence: [
      {
        field: 'official_ats_board',
        quote: `${title} (${loc}) verified on ${params.officialHomeDomain}: "${snippet}"`,
      },
    ],
  };
}

export function extractDatesFromText(pageText: string): {
  openDate: string | null;
  deadline: string | null;
  examDate: string | null;
  isTentative: boolean;
  evidenceQuote: string | null;
} {
  const clean = pageText.replace(/\s+/g, ' ').trim();
  const datePattern =
    /\b(?:\d{1,2}\s*(?:st|nd|rd|th)?\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*[,\s]+202[6-9]|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\s+\d{1,2}\s*(?:st|nd|rd|th)?[,\s]+202[6-9]|\d{1,2}[\/.-]\d{1,2}[\/.-]202[6-9]|202[6-9]-\d{2}-\d{2})\b/gi;

  let openDate: string | null = null;
  let deadline: string | null = null;
  let examDate: string | null = null;
  let evidenceQuote: string | null = null;
  let isTentative = false;

  const matches = [...clean.matchAll(datePattern)];
  for (const m of matches) {
    const raw = m[0];
    const iso = normalizeHumanDateToIso(raw);
    if (!iso || iso < '2026-10-01') continue;

    const idx = m.index ?? 0;
    const rawPrefix = clean.slice(Math.max(0, idx - 80), idx);
    // Split on sentence boundaries AND conjunctions between clauses so "X on DATE1 and Y by DATE2" doesn't cross over
    const clause = (rawPrefix.split(/[.;|\n]|\band\b/i).pop() || rawPrefix).trim();
    const localCtx = `${clause} ${raw}`.trim();
    const lowerPrefix = clause.toLowerCase();

    if (/tentative|expected|proposed|likely|probable|subject to change/i.test(rawPrefix.toLowerCase())) {
      isTentative = true;
    }

    if (
      /\b(degree\s*requirements?|qualifying\s*exam(?:ination)?|final\s*year|mark\s*sheet|graduation|pass(?:ing)?\s*certificate|provisional\s*certificate|eligible\s*candidates?)\b/i.test(
        lowerPrefix
      )
    ) {
      continue;
    }

    if (
      !deadline &&
      (/\b(?:last\s*date|deadline|closing\s*date|closes?\s*(?:on|by)?|apply\s*(?:by|before|till|until|up\s*to)|submission\s*(?:ends|deadline|last\s*date|till)|valid\s*(?:till|until|up\s*to)|on\s*or\s*before|latest\s*by|end\s*date|extended\s*(?:till|to|up\s*to))\b/i.test(
        lowerPrefix
      ) ||
        (/\b(?:application|registration|submission|correction)\s+(?:window|dates?|period)\b/i.test(rawPrefix.toLowerCase()) &&
          /(?:\bto\s*:?$|\s+-\s+$)/i.test(lowerPrefix)))
    ) {
      deadline = iso;
      if (!evidenceQuote) evidenceQuote = localCtx;
    } else if (
      !examDate &&
      /\b(?:exam(?:ination)?\s*(?:date|schedule)|commencement\s*of\s*exam(?:ination)?|written\s*exam|test\s*date|cbt\s*(?:on|date)|written\s*test|scheduled\s*(?:for|on))\b/i.test(
        lowerPrefix
      )
    ) {
      examDate = iso;
      if (!evidenceQuote) evidenceQuote = localCtx;
    } else if (
      !openDate &&
      /\b(?:open(?:s|ing)?(?:\s*on|\s*from)?|commences?|registration\s*starts?|application\s*(?:starts?|window)|starts?\s*(?:from|on)|begins?\s*(?:on|from)?)\b/i.test(
        lowerPrefix
      )
    ) {
      openDate = iso;
      if (!evidenceQuote) evidenceQuote = localCtx;
    }
  }

  return { openDate, deadline, examDate, isTentative, evidenceQuote };
}

export function deterministicVerifyPortalNotice(params: {
  url: string;
  category: Category;
  subcategory: string | null;
  organization: string;
  title: string;
  pageText: string;
  contextText?: string;
}): VerifiedOpportunity | null {
  const cleanUrl = cleanTrackingUrl(params.url);
  const title = params.title.trim();
  const hasRichPageText = params.pageText.length >= 160 && !params.pageText.startsWith('Official PDF notice reachable at');
  const combinedText = (hasRichPageText ? params.pageText : `${params.contextText || ''} ${params.pageText}`)
    .replace(/\s+/g, ' ')
    .trim();

  if (
    /\b(rejected\s*applications?|selection\s*panel|provisional\s*panel|shortlisted|waitlist|merit\s*list|final\s*result|interview\s*schedule|events?\s*calendar|exam\s*calendar|stay\s*updated|no\s*candidates\s*are\s*qualified|admit\s*card|answer\s*key|objections?|declaration\s*of\s*result|cut-off|marks\s*information|ldce|limited\s*departmental|departmental\s*competitive)\b/i.test(
      title
    )
  ) {
    return null;
  }
  if (!title || combinedText.length < 70) return null;
  if (!titleGroundedInPage(title, combinedText)) return null;
  if (requiresPhysicalEnduranceTest(`${title} ${combinedText.slice(0, 3000)}`)) return null;

  const extracted = extractDatesFromText(combinedText);
  // Strict bar: only add brand-new portal notices when at least one verifiable future/active date exists
  if (!extracted.deadline && !extracted.examDate && !extracted.openDate) {
    return null;
  }

  const today = todayInIST();
  if (extracted.deadline && extracted.deadline < today) {
    return null;
  }
  if (!extracted.deadline && (!extracted.examDate || extracted.examDate < today) && (!extracted.openDate || extracted.openDate < today)) {
    return null;
  }
  const status: VerificationStatus =
    extracted.deadline && extracted.deadline < today
      ? 'closed'
      : extracted.isTentative
        ? 'tentative'
        : extracted.deadline || extracted.examDate
          ? 'verified'
          : 'needs_review';

  return {
    title,
    category: params.category,
    subcategory: params.subcategory,
    organization: params.organization,
    cycle_year: '2027',
    summary: `Verified from official portal (${params.organization}): ${combinedText.slice(0, 180)}...`,
    eligibility_summary: 'Check official notice PDF/page for B.Tech ECE and 2027 batch eligibility.',
    eligibility_criteria: `Verified on ${params.organization} official notice. Confirm branch & degree cutoff on notification.`,
    branch_eligibility: /\bece\b|electronics/i.test(combinedText)
      ? 'ECE mentioned on notice (verify post details)'
      : 'Verify ECE eligibility in official notice',
    graduation_year_eligibility: 'Verify cutoff on official notice',
    location_mode: 'All India',
    physical_test_required: false,
    source_url: cleanUrl,
    official_notification_url: cleanUrl,
    official_application_url: cleanUrl,
    application_open_date: extracted.openDate,
    application_deadline: extracted.deadline,
    exam_date: extracted.examDate,
    result_date: null,
    programme_start_date: null,
    programme_end_date: null,
    date_notes: extracted.evidenceQuote || `Extracted from official notice at ${cleanUrl}`,
    date_status: extracted.isTentative ? 'tentative' : 'confirmed',
    dates_verified: status === 'verified',
    verification_status: status,
    confidence: status === 'verified' ? 0.85 : 0.65,
    profile_fit_verified: /\bece\b|electronics|all\s*graduates|engineering|b\.?tech/i.test(combinedText),
    compensation: null,
    evidence: [
      {
        field: 'official_portal_extract',
        quote: extracted.evidenceQuote || combinedText.slice(0, 180),
      },
    ],
  };
}

const AIA_PEM_CACHE = new Map<string, string>();
const MAX_AIA_CACHE = 64;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const AIA_MISSING_ISSUER_CODES = new Set([
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_GET_ISSUER_CERT',
]);

async function resolveAiaChainForHost(hostname: string, maxHops = 2): Promise<string[]> {
  const extraPems: string[] = [];
  const visited = new Set<string>();

  const peekAiaUris = () =>
    new Promise<string[]>((resolve) => {
    const socket = tls.connect(
      {
        host: hostname,
        port: 443,
        servername: hostname,
        // Peek AIA URI header only (0 HTTP bytes sent); actual HTTPS connection below still validates rejectUnauthorized: true.
        rejectUnauthorized: false,
        secureOptions: crypto.constants.SSL_OP_LEGACY_SERVER_CONNECT,
        timeout: 4500,
      },
        () => {
          const uris: string[] = [];
          let current: tls.DetailedPeerCertificate | undefined = socket.getPeerCertificate(true);
          for (let depth = 0; depth < 4 && current; depth++) {
            const list = current.infoAccess?.['CA Issuers - URI'] || [];
            uris.push(...list);
            if (!current.issuerCertificate || current.issuerCertificate === current) break;
            current = current.issuerCertificate;
          }
          socket.destroy();
          resolve([...new Set(uris)]);
        }
      );
      socket.on('error', () => resolve([]));
      socket.on('timeout', () => {
        socket.destroy();
        resolve([]);
      });
    });

  const queue = await peekAiaUris();
  for (let hop = 0; hop < maxHops && queue.length > 0; hop++) {
    const aiaUrl = queue.shift();
    if (!aiaUrl || visited.has(aiaUrl) || !/^https?:\/\//i.test(aiaUrl)) continue;
    visited.add(aiaUrl);
    try {
      let pem = AIA_PEM_CACHE.get(aiaUrl);
      if (!pem) {
        const res = await fetch(aiaUrl, { signal: AbortSignal.timeout(4000) });
        if (!res.ok) continue;
        const buf = Buffer.from(await res.arrayBuffer());
        const asText = buf.toString('utf8');
        pem = asText.includes('BEGIN CERTIFICATE') ? asText : new crypto.X509Certificate(buf).toString();
        if (AIA_PEM_CACHE.size >= MAX_AIA_CACHE) {
          const oldestKey = AIA_PEM_CACHE.keys().next().value;
          if (oldestKey) AIA_PEM_CACHE.delete(oldestKey);
        }
        AIA_PEM_CACHE.set(aiaUrl, pem);
      }
      extraPems.push(pem);
      const certObj = new crypto.X509Certificate(pem);
      const parentUris = certObj.infoAccess?.match(/CA Issuers - URI:([^\s\n]+)/g) || [];
      for (const m of parentUris) {
        queue.push(m.replace('CA Issuers - URI:', '').trim());
      }
    } catch {
      // Ignore individual AIA fetch errors cleanly
    }
  }

  return extraPems;
}

function requestNodeHttpOnce(
  targetUrl: string,
  timeoutMs: number,
  extraPems: string[],
  hops = 0
): Promise<{ status: number; finalUrl: string; contentType: string; bodyBuffer: Buffer }> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(targetUrl);
    const isHttps = parsed.protocol === 'https:';
    const requester = isHttps ? https.get : http.get;

    const req = requester(
      targetUrl,
      {
        family: 4,
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.9,*/*;q=0.7',
          'Accept-Language': 'en-IN,en;q=0.9',
        },
        timeout: timeoutMs,
        ...(isHttps
          ? {
              rejectUnauthorized: true,
              ca: extraPems.length ? [...tls.rootCertificates, ...extraPems] : undefined,
              secureOptions: crypto.constants.SSL_OP_LEGACY_SERVER_CONNECT,
            }
          : {}),
      },
      (res) => {
        const status = res.statusCode || 0;
        const location = res.headers.location;
        if (status >= 300 && status < 400 && location && hops < 4) {
          res.resume();
          try {
            const nextUrl = new URL(location, targetUrl).toString();
            resolve(requestNodeHttpOnce(nextUrl, timeoutMs, extraPems, hops + 1));
          } catch (err) {
            reject(err);
          }
          return;
        }

        const chunks: Buffer[] = [];
        let total = 0;
        res.on('data', (chunk: Buffer) => {
          if (total < MAX_BODY_BYTES) {
            chunks.push(chunk);
            total += chunk.length;
          }
        });
        res.on('end', () => {
          resolve({
            status,
            finalUrl: targetUrl,
            contentType: String(res.headers['content-type'] || ''),
            bodyBuffer: Buffer.concat(chunks),
          });
        });
      }
    );

    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error(`Timeout after ${timeoutMs}ms`));
    });
  });
}

async function fetchViaNodeHttpsStrictAia(
  url: string,
  timeoutMs: number
): Promise<{ status: number; finalUrl: string; contentType: string; bodyBuffer: Buffer }> {
  try {
    return await requestNodeHttpOnce(url, timeoutMs, []);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code || '';
    if (url.startsWith('https://') && AIA_MISSING_ISSUER_CODES.has(code)) {
      const aiaPems = await resolveAiaChainForHost(new URL(url).hostname);
      if (aiaPems.length > 0) {
        return await requestNodeHttpOnce(url, timeoutMs, aiaPems);
      }
    }
    throw err;
  }
}

export function extractPdfTextFromBuffer(pdfBuffer: Buffer): string {
  const capped = pdfBuffer.subarray(0, 1_500_000);
  const latin = capped.toString('latin1');
  const chunks: string[] = [];

  const pushDecodedText = (content: string) => {
    const literalRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
    let m: RegExpExecArray | null;
    while ((m = literalRegex.exec(content)) !== null && chunks.length < 4000) {
      const cleaned = m[1]
        .replace(/\\n|\\r|\\t/g, ' ')
        .replace(/\\\(/g, '(')
        .replace(/\\\)/g, ')')
        .replace(/\\\\/g, '\\')
        .replace(/[^\x20-\x7E]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (cleaned.length >= 2) chunks.push(cleaned);
    }
  };

  let cursor = 0;
  let streamsChecked = 0;
  while (streamsChecked < 40 && chunks.join(' ').length < 12000) {
    const startTag = latin.indexOf('stream', cursor);
    if (startTag === -1) break;
    const endTag = latin.indexOf('endstream', startTag + 6);
    if (endTag === -1) break;
    streamsChecked++;
    let payloadStart = startTag + 6;
    if (capped[payloadStart] === 0x0d && capped[payloadStart + 1] === 0x0a) payloadStart += 2;
    else if (capped[payloadStart] === 0x0a || capped[payloadStart] === 0x0d) payloadStart += 1;

    const slice = capped.subarray(payloadStart, endTag);
    cursor = endTag + 9;
    try {
      const inflated = zlib.inflateSync(slice).toString('latin1');
      pushDecodedText(inflated);
    } catch {
      pushDecodedText(slice.toString('latin1'));
    }
  }

  return chunks.join(' ').replace(/\s+/g, ' ').trim().slice(0, 12000);
}

function buildSuccessPageResult(params: {
  url: string;
  finalUrl: string;
  status: number;
  contentType: string;
  rawText: string;
  pdfBuffer?: Buffer;
}): PageFetchResult {
  if (params.contentType.includes('application/pdf') || params.url.toLowerCase().endsWith('.pdf')) {
    const pdfText = params.pdfBuffer ? extractPdfTextFromBuffer(params.pdfBuffer) : '';
    return {
      ok: true,
      status: params.status,
      url: params.url,
      finalUrl: params.finalUrl,
      title: 'Official PDF Notification',
      text: pdfText.length >= 80 ? pdfText : `Official PDF notice reachable at ${params.finalUrl}.`,
      rawHtml: '',
      contentType: params.contentType,
    };
  }
  const { title, text } = stripHtmlToText(params.rawText);
  const compactHtml = params.rawText
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/\s+/g, ' ');
  return {
    ok: true,
    status: params.status,
    url: params.url,
    finalUrl: params.finalUrl,
    title,
    text: text.slice(0, 18000),
    rawHtml: compactHtml.slice(0, 140000),
    contentType: params.contentType,
  };
}

async function fetchWithRetry(url: string, maxAttempts = 2, timeoutMs = 7000): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.9,*/*;q=0.7',
          'Accept-Language': 'en-IN,en;q=0.9',
        },
        redirect: 'follow',
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (response.ok || (response.status >= 400 && response.status < 500 && response.status !== 429)) {
        return response;
      }
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      clearTimeout(timer);
      lastError = error;
      const causeCode = (error as { cause?: { code?: string } })?.cause?.code || '';
      if (causeCode.includes('SSL') || causeCode.includes('CERT') || AIA_MISSING_ISSUER_CODES.has(causeCode)) {
        break;
      }
    }

    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 300 * attempt));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export async function fetchOfficialPage(
  rawUrl: string,
  options?: { maxAttempts?: number; timeoutMs?: number }
): Promise<PageFetchResult> {
  const url = cleanTrackingUrl(rawUrl);
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { ok: false, status: 0, url, finalUrl: url, title: '', text: '', rawHtml: '', contentType: '', error: 'Unsupported URL scheme' };
    }
  } catch {
    return { ok: false, status: 0, url, finalUrl: url, title: '', text: '', rawHtml: '', contentType: '', error: 'Invalid URL' };
  }

  const maxAttempts = options?.maxAttempts ?? 1;
  const timeoutMs = options?.timeoutMs ?? 6500;

  try {
    const response = await fetchWithRetry(url, maxAttempts, timeoutMs);
    const contentType = response.headers.get('content-type') || '';

    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        url,
        finalUrl: response.url || url,
        title: '',
        text: '',
        rawHtml: '',
        contentType,
        error: `HTTP ${response.status}`,
      };
    }

    const isPdf = contentType.includes('application/pdf') || url.toLowerCase().endsWith('.pdf');
    const pdfBuffer = isPdf ? Buffer.from(await response.arrayBuffer()) : undefined;
    const rawText = isPdf ? '' : await response.text();
    return buildSuccessPageResult({
      url,
      finalUrl: response.url || url,
      status: response.status,
      contentType,
      rawText,
      pdfBuffer,
    });
  } catch (primaryError) {
    // Fallback to Node https with legacy renegotiation + strict AIA intermediate cert resolution for Indian govt portals
    try {
      const legacyRes = await fetchViaNodeHttpsStrictAia(url, timeoutMs);
      if (legacyRes.status < 200 || legacyRes.status >= 400) {
        return {
          ok: false,
          status: legacyRes.status,
          url,
          finalUrl: legacyRes.finalUrl,
          title: '',
          text: '',
          rawHtml: '',
          contentType: legacyRes.contentType,
          error: `HTTP ${legacyRes.status}`,
        };
      }
      const isPdf = legacyRes.contentType.includes('application/pdf') || url.toLowerCase().endsWith('.pdf');
      const rawText = isPdf ? '' : legacyRes.bodyBuffer.toString('utf8');
      return buildSuccessPageResult({
        url,
        finalUrl: legacyRes.finalUrl,
        status: legacyRes.status,
        contentType: legacyRes.contentType,
        rawText,
        pdfBuffer: isPdf ? legacyRes.bodyBuffer : undefined,
      });
    } catch {
      return {
        ok: false,
        status: 0,
        url,
        finalUrl: url,
        title: '',
        text: '',
        rawHtml: '',
        contentType: '',
        error: primaryError instanceof Error ? primaryError.message : String(primaryError),
      };
    }
  }
}

export async function parseAndVerify(
  url: string,
  category: Category,
  pageText: string,
  hintOrganization?: string | null
): Promise<VerifiedOpportunity | null> {
  if (!process.env.OPENAI_API_KEY) return null;
  if (!pageText || pageText.trim().length < 80) return null;

  const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  const today = todayInIST();

  const prompt = [
    `You are an uncompromising verification extractor for OpportunityOS. Today (IST) is ${today}.`,
    `Candidate Profile:`,
    `- Degree: ${CANDIDATE_PROFILE.degree}`,
    `- Graduation Year: ${CANDIDATE_PROFILE.graduationYear}`,
    `- Institution: ${CANDIDATE_PROFILE.institution}`,
    `- Location: ${CANDIDATE_PROFILE.locationPreference}`,
    `- Min Full-Time CTC: INR ${CANDIDATE_PROFILE.minFullTimeLpa} LPA; Min Internship Stipend: INR ${CANDIDATE_PROFILE.minInternshipMonthlyInr}/month`,
    `- Exclude recruitments requiring physical running, PET, PST, or endurance tests unless a non-physical civil/technical track exists.`,
    `Instructions:`,
    `1. Extract ONLY facts directly supported by the official page text below. NEVER invent deadlines, exam dates, salary, or eligibility.`,
    `2. Determine whether B.Tech ECE (${CANDIDATE_PROFILE.graduationYear} graduating batch) is eligible individually. Never assume every graduate role accepts ECE.`,
    `3. Set "date_status" to one of: "confirmed", "tentative", "expected", "unannounced".`,
    `4. Set "verification_status" to "verified" | "tentative" | "awaiting_notification" | "needs_review" | "closed".`,
    `5. Include at least one exact verbatim quote from the page text inside "evidence".`,
    `Source URL: ${url}`,
    `Category hint: ${category}`,
    hintOrganization ? `Organization hint: ${hintOrganization}` : '',
    `--- OFFICIAL PAGE TEXT ---`,
    pageText.slice(0, 12000),
  ]
    .filter(Boolean)
    .join('\n');

  const completion = await openai.chat.completions.create({
    model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    temperature: 0.1,
    response_format: { type: 'json_object' },
    messages: [{ role: 'user', content: prompt }],
  });

  const rawContent = completion.choices[0]?.message?.content;
  if (!rawContent) return null;

  const parsed = JSON.parse(rawContent) as Record<string, unknown>;
  if (parsed.relevant === false || typeof parsed.title !== 'string' || !parsed.title.trim()) {
    return null;
  }

  const title = parsed.title.trim();
  const organization =
    typeof parsed.organization === 'string' && parsed.organization.trim()
      ? parsed.organization.trim()
      : hintOrganization || new URL(url).hostname.replace(/^www\./, '');
  const summary = typeof parsed.summary === 'string' ? parsed.summary.trim() : '';
  const eligibilityCriteria =
    typeof parsed.eligibility_criteria === 'string'
      ? parsed.eligibility_criteria.trim()
      : typeof parsed.eligibility_summary === 'string'
        ? parsed.eligibility_summary.trim()
        : 'Check official notification for exact eligibility.';
  const compensation = typeof parsed.compensation === 'string' && parsed.compensation.trim() ? parsed.compensation.trim() : null;

  if (compensationBelowTarget(category, compensation, summary)) return null;
  const physicalRequired =
    Boolean(parsed.physical_test_required) || requiresPhysicalEnduranceTest(`${title} ${summary} ${eligibilityCriteria}`);
  if (physicalRequired) return null;

  const openDate = toIso(typeof parsed.application_open_date === 'string' ? parsed.application_open_date : null);
  const deadline = toIso(typeof parsed.application_deadline === 'string' ? parsed.application_deadline : null);
  const examDate = toIso(typeof parsed.exam_date === 'string' ? parsed.exam_date : null);
  const resultDate = toIso(typeof parsed.result_date === 'string' ? parsed.result_date : null);
  const progStart = toIso(typeof parsed.programme_start_date === 'string' ? parsed.programme_start_date : null);
  const progEnd = toIso(typeof parsed.programme_end_date === 'string' ? parsed.programme_end_date : null);

  const rawEvidence = Array.isArray(parsed.evidence)
    ? parsed.evidence
        .filter(
          (item): item is { field: string; quote: string } =>
            Boolean(item) && typeof item.field === 'string' && typeof item.quote === 'string'
        )
        .filter((item) => quoteIsEvidence(item.quote, pageText))
    : [];

  const titleOk = titleGroundedInPage(title, pageText);
  const hasAnyDate = Boolean(openDate || deadline || examDate || resultDate || progStart);
  const validDateStatus: DateStatus =
    parsed.date_status === 'confirmed' ||
    parsed.date_status === 'tentative' ||
    parsed.date_status === 'expected'
      ? parsed.date_status
      : 'unannounced';

  let verificationStatus: VerificationStatus =
    parsed.verification_status === 'verified' ||
    parsed.verification_status === 'tentative' ||
    parsed.verification_status === 'awaiting_notification' ||
    parsed.verification_status === 'needs_review' ||
    parsed.verification_status === 'closed'
      ? parsed.verification_status
      : 'needs_review';

  if (deadline && deadline < today) {
    verificationStatus = 'closed';
  } else if (verificationStatus === 'verified' && (!titleOk || rawEvidence.length === 0 || validDateStatus !== 'confirmed')) {
    verificationStatus = validDateStatus === 'tentative' ? 'tentative' : hasAnyDate ? 'needs_review' : 'awaiting_notification';
  }

  const cleanSource = cleanTrackingUrl(url);
  const notifUrl =
    typeof parsed.official_notification_url === 'string' && parsed.official_notification_url.startsWith('http')
      ? cleanTrackingUrl(parsed.official_notification_url)
      : cleanSource;
  const applyUrl =
    typeof parsed.official_application_url === 'string' && parsed.official_application_url.startsWith('http')
      ? cleanTrackingUrl(parsed.official_application_url)
      : cleanSource;

  return {
    title,
    category,
    subcategory: typeof parsed.subcategory === 'string' ? parsed.subcategory.trim() : null,
    organization,
    cycle_year: typeof parsed.cycle_year === 'string' && parsed.cycle_year.trim() ? parsed.cycle_year.trim() : '2027',
    summary,
    eligibility_summary: eligibilityCriteria,
    eligibility_criteria: eligibilityCriteria,
    branch_eligibility:
      typeof parsed.branch_eligibility === 'string' && parsed.branch_eligibility.trim()
        ? parsed.branch_eligibility.trim()
        : 'Verify ECE eligibility in official notice',
    graduation_year_eligibility:
      typeof parsed.graduation_year_eligibility === 'string' && parsed.graduation_year_eligibility.trim()
        ? parsed.graduation_year_eligibility.trim()
        : 'Verify 2027 batch cutoff',
    location_mode:
      typeof parsed.location_mode === 'string' && parsed.location_mode.trim()
        ? parsed.location_mode.trim()
        : 'All India',
    physical_test_required: false,
    source_url: cleanSource,
    official_notification_url: notifUrl,
    official_application_url: applyUrl,
    application_open_date: openDate,
    application_deadline: deadline,
    exam_date: examDate,
    result_date: resultDate,
    programme_start_date: progStart,
    programme_end_date: progEnd,
    date_notes:
      typeof parsed.date_notes === 'string' && parsed.date_notes.trim()
        ? parsed.date_notes.trim()
        : 'Verified against official webpage',
    date_status: validDateStatus,
    dates_verified: verificationStatus === 'verified',
    verification_status: verificationStatus,
    confidence:
      typeof parsed.confidence === 'number' && Number.isFinite(parsed.confidence)
        ? Math.min(1, Math.max(0.1, parsed.confidence))
        : verificationStatus === 'verified'
          ? 0.9
          : 0.65,
    profile_fit_verified: Boolean(parsed.profile_fit_verified),
    compensation,
    evidence: rawEvidence.length ? rawEvidence : [{ field: 'official_url', quote: `Fetched ${cleanSource}` }],
  };
}
