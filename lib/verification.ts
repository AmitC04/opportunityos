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

export function toIso(value?: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  const match = trimmed.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (!match) return null;
  const iso = match[1];
  const parsed = Date.parse(`${iso}T00:00:00Z`);
  return Number.isNaN(parsed) ? null : iso;
}

export function stripHtmlToText(html: string): { title: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = (titleMatch?.[1] || '')
    .replace(/&amp;/g, '&')
    .replace(/&ndash;/g, '–')
    .replace(/&mdash;/g, '—')
    .replace(/\s+/g, ' ')
    .trim();

  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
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

  // Allow matching when punctuation/whitespace differs slightly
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

  // Government/PSU Pay Matrix levels & civil service grades meet compensation goals unless stated otherwise
  if (category === 'government_job' || category === 'psu' || category === 'pg_entrance' || category === 'scholarship' || category === 'research') {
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

async function fetchWithRetry(url: string, maxAttempts = 2, timeoutMs = 6000): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,application/pdf;q=0.8,*/*;q=0.7',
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
    }

    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export async function fetchOfficialPage(rawUrl: string, options?: { maxAttempts?: number; timeoutMs?: number }): Promise<PageFetchResult> {
  const url = cleanTrackingUrl(rawUrl);
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { ok: false, status: 0, url, finalUrl: url, title: '', text: '', contentType: '', error: 'Unsupported URL scheme' };
    }
  } catch {
    return { ok: false, status: 0, url, finalUrl: url, title: '', text: '', contentType: '', error: 'Invalid URL' };
  }

  try {
    const response = await fetchWithRetry(url, options?.maxAttempts ?? 2, options?.timeoutMs ?? 6000);
    const contentType = response.headers.get('content-type') || '';

    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        url,
        finalUrl: response.url || url,
        title: '',
        text: '',
        contentType,
        error: `HTTP ${response.status}`,
      };
    }

    if (contentType.includes('application/pdf')) {
      return {
        ok: true,
        status: response.status,
        url,
        finalUrl: response.url || url,
        title: 'Official PDF Notification',
        text: `Official PDF notice reachable at ${response.url || url}.`,
        contentType,
      };
    }

    const raw = await response.text();
    const { title, text } = stripHtmlToText(raw);
    return {
      ok: true,
      status: response.status,
      url,
      finalUrl: response.url || url,
      title,
      text: text.slice(0, 18000),
      contentType,
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      url,
      finalUrl: url,
      title: '',
      text: '',
      contentType: '',
      error: error instanceof Error ? error.message : String(error),
    };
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
    `4. Set "verification_status" to:`,
    `   - "closed" if application_deadline < ${today} or page explicitly states registrations closed.`,
    `   - "verified" ONLY when official source text explicitly confirms dates/status with verbatim quotes.`,
    `   - "tentative" when dates are tentative/proposed or based on academic calendar subject to change.`,
    `   - "awaiting_notification" when official announcement/dates are not published yet.`,
    `   - "needs_review" when dates conflict, branch eligibility is ambiguous for ECE, or evidence is partial.`,
    `5. Include at least one exact verbatim quote from the page text inside "evidence" ([{ "field": "...", "quote": "..." }]).`,
    `Return valid JSON matching this schema:`,
    `{
      "relevant": boolean,
      "title": string,
      "organization": string,
      "subcategory": string | null,
      "cycle_year": string,
      "summary": string,
      "eligibility_criteria": string,
      "branch_eligibility": string,
      "graduation_year_eligibility": string,
      "location_mode": string,
      "physical_test_required": boolean,
      "official_notification_url": string,
      "official_application_url": string,
      "application_open_date": "YYYY-MM-DD" | null,
      "application_deadline": "YYYY-MM-DD" | null,
      "exam_date": "YYYY-MM-DD" | null,
      "result_date": "YYYY-MM-DD" | null,
      "programme_start_date": "YYYY-MM-DD" | null,
      "programme_end_date": "YYYY-MM-DD" | null,
      "date_notes": string,
      "date_status": "confirmed" | "tentative" | "expected" | "unannounced",
      "verification_status": "verified" | "tentative" | "awaiting_notification" | "needs_review" | "closed",
      "profile_fit_verified": boolean,
      "compensation": string | null,
      "confidence": number,
      "evidence": [{ "field": string, "quote": string }]
    }`,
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

  if (compensationBelowTarget(category, compensation, summary)) {
    return null;
  }

  const physicalRequired =
    Boolean(parsed.physical_test_required) || requiresPhysicalEnduranceTest(`${title} ${summary} ${eligibilityCriteria}`);
  if (physicalRequired) {
    // Section 6: Exclude recruitments requiring physical running/endurance tests
    return null;
  }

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
