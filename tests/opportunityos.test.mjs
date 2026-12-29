import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';

import {
  buildDedupeKey,
  cleanTrackingUrl,
  computeNextReminderDate,
  dayDelta,
  isEligibleForReminders,
  nextActionableDate,
  reminderCadenceDays,
} from '../lib/dedupe.ts';
import {
  compensationBelowTarget,
  deterministicVerifyPortalNotice,
  extractDatesFromText,
  extractPdfTextFromBuffer,
  isEligibleIndiaOrRemoteLocation,
  normalizeHumanDateToIso,
  quoteIsEvidence,
  requiresPhysicalEnduranceTest,
  titleGroundedInPage,
  toIso,
  verifyOfficialAtsPosting,
} from '../lib/verification.ts';
import {
  chunkDomainClauses,
  extractPortalNoticeLinks,
  isPrimaryCategory,
  shouldApplyKeylessDateUpdate,
  verifyGsocProgramPayload,
} from '../lib/discovery.ts';
import { OFFICIAL_DOMAINS, OFFICIAL_PORTAL_FEEDS } from '../lib/sources.ts';
import {
  BRIEFING_ZERO_NEW_MESSAGE,
  buildBriefingReportFromData,
} from '../lib/briefing.ts';

test('dedupe_key normalizes organization, title, and cycle year without duplicates', () => {
  const a = buildDedupeKey('Bharat Heavy Electricals Limited (BHEL)', 'BHEL Engineer / Executive Trainee 2027', '2027');
  const b = buildDedupeKey('Bharat Heavy Electricals Limited (BHEL)', 'BHEL Engineer Executive Trainee', '2027');
  const c = buildDedupeKey('GATE Committee', 'GATE 2028', '2028');
  const d = buildDedupeKey('GATE Committee', 'GATE 2027', '2027');

  assert.equal(a, b);
  assert.notEqual(c, d);
  assert.equal(
    cleanTrackingUrl('https://cmat.nta.nic.in/?utm_source=chatgpt.com&id=42'),
    'https://cmat.nta.nic.in/?id=42'
  );
});

test('verification helpers validate ISO dates, grounding, compensation floor, and physical tests', () => {
  assert.equal(toIso('2027-02-13'), '2027-02-13');
  assert.equal(toIso('Feb 2027 tentative'), null);

  assert.equal(
    titleGroundedInPage('BARC OCES / DGFS 2027', 'Welcome to BARC OCES DGFS recruitment portal'),
    true
  );
  assert.equal(titleGroundedInPage('Google Summer of Code 2027', 'Unrelated state portal page'), false);

  assert.equal(
    quoteIsEvidence(
      'Application window opens 15 March 2027',
      'Official notice: The application window opens 15 March 2027 for contributors.'
    ),
    true
  );
  assert.equal(quoteIsEvidence('Guaranteed 25 LPA package', 'Official notice for entrance exam'), false);

  // Candidate floor: >= 10 LPA FT, >= 15,000/month intern
  assert.equal(compensationBelowTarget('full_time', '6.5 LPA'), true);
  assert.equal(compensationBelowTarget('full_time', '12 LPA'), false);
  assert.equal(compensationBelowTarget('internship', '₹10,000/month'), true);
  assert.equal(compensationBelowTarget('internship', '₹25,000/month'), false);
  assert.equal(compensationBelowTarget('government_job', 'Level 7 Pay Matrix'), false);

  // Physical running / endurance test filter
  assert.equal(requiresPhysicalEnduranceTest('Sub Inspector with 1600m run and PET/PST'), true);
  assert.equal(requiresPhysicalEnduranceTest('Scientific Officer CBT and interview; no running test'), false);
});

test('discovery search query chunks stay within 32-token search budget', () => {
  const queries = chunkDomainClauses(
    OFFICIAL_DOMAINS.government_job,
    'India central state government recruitment 2027 notification application last date'
  );
  assert.ok(queries.length >= 4);
  for (const q of queries) {
    const words = q.trim().split(/\s+/).length;
    assert.ok(words <= 32, `Query exceeded 32 tokens (${words}): ${q}`);
  }
});

test('intelligent reminder cadence and stop rules work independently for deadlines and exams', () => {
  assert.equal(reminderCadenceDays(45), 3);
  assert.equal(reminderCadenceDays(30), 2);
  assert.equal(reminderCadenceDays(8), 2);
  assert.equal(reminderCadenceDays(7), 1);
  assert.equal(reminderCadenceDays(1), 1);
  assert.equal(reminderCadenceDays(0), 1);

  assert.equal(dayDelta('2027-01-12', '2026-12-22'), 21);

  assert.equal(
    isEligibleForReminders({ archived: false, verification_status: 'verified', user_status: 'interested' }),
    true
  );
  assert.equal(
    isEligibleForReminders({ archived: false, verification_status: 'verified', user_status: 'not_interested' }),
    false
  );
  assert.equal(
    isEligibleForReminders({ archived: false, verification_status: 'verified', user_status: 'completed' }),
    false
  );

  // When not applied yet, reminder schedules immediately before first ping
  const notAppliedNext = computeNextReminderDate(
    {
      archived: false,
      verification_status: 'verified',
      user_status: 'interested',
      application_open_date: null,
      application_deadline: '2027-01-12',
      exam_date: '2027-03-13',
      result_date: null,
      reminder_state: {},
    },
    '2026-12-22'
  );
  assert.equal(notAppliedNext, '2026-12-22');

  // Once applied, application_deadline reminders stop while exam_date reminders still schedule
  const appliedNext = computeNextReminderDate(
    {
      archived: false,
      verification_status: 'verified',
      user_status: 'applied',
      application_open_date: null,
      application_deadline: '2026-12-25',
      exam_date: '2027-02-13',
      result_date: null,
      reminder_state: { 'exam_date:2027-02-13': '2026-12-20T03:00:00.000Z' },
    },
    '2026-12-22'
  );
  // exam_date is 53 days away -> cadence is every 3 days -> 2026-12-20 + 3d = 2026-12-23
  assert.equal(appliedNext, '2026-12-23');

  // If official date changes to 2027-02-20, new date key has no prior reminder -> reschedules to today!
  const rescheduledNext = computeNextReminderDate(
    {
      archived: false,
      verification_status: 'verified',
      user_status: 'applied',
      application_open_date: null,
      application_deadline: '2026-12-25',
      exam_date: '2027-02-20',
      result_date: null,
      reminder_state: { 'exam_date:2027-02-13': '2026-12-20T03:00:00.000Z' },
    },
    '2026-12-22'
  );
  assert.equal(rescheduledNext, '2026-12-22');
});

test('daily briefing builds accurate buckets and zero-discovery fallback message without fabrication', () => {
  const sampleOpp = {
    id: 'opp-1',
    dedupe_key: 'barc::oces::2027',
    title: 'BARC OCES 2027',
    category: 'psu',
    subcategory: 'Scientific Officer',
    organization: 'BARC',
    cycle_year: '2027',
    summary: 'Electronics recruitment',
    eligibility_summary: 'B.Tech ECE 60%',
    eligibility_criteria: 'B.Tech ECE 60%',
    branch_eligibility: 'ECE explicitly eligible',
    graduation_year_eligibility: '2027 batch eligible',
    location_mode: 'All India',
    physical_test_required: false,
    source_url: 'https://www.barcocesexam.in/',
    official_notification_url: 'https://www.barcocesexam.in/',
    official_application_url: 'https://www.barcocesexam.in/',
    source_research_link: null,
    source_domain: 'barcocesexam.in',
    application_open_date: '2026-12-15',
    application_deadline: '2026-12-24',
    exam_date: '2026-12-29',
    result_date: null,
    programme_start_date: null,
    programme_end_date: null,
    date_notes: 'Confirmed',
    date_status: 'confirmed',
    dates_verified: true,
    verification_status: 'verified',
    user_status: 'interested',
    next_reminder_date: '2026-12-22',
    confidence: 0.95,
    profile_fit_verified: true,
    compensation: 'Level 10',
    evidence: [],
    discovered_at: '2026-12-22T10:00:00.000Z',
    last_verified_at: '2026-12-22T10:00:00.000Z',
    last_reminded_at: null,
    reminder_state: {},
    archived: false,
  };

  const report = buildBriefingReportFromData({
    opportunities: [sampleOpp],
    latestScan: {
      id: 'scan-1',
      trigger_type: 'import',
      status: 'completed',
      started_at: '2026-12-22T10:00:00.000Z',
      completed_at: '2026-12-22T10:01:00.000Z',
      sources_scanned: 128,
      records_added: 138,
      records_updated: 0,
      duplicates_skipped: 0,
      failed_sources: [],
      error_message: null,
      summary: {},
    },
    recentChanges: [],
    now: new Date('2026-12-22T08:00:00+05:30'),
  });

  assert.equal(report.newOpportunities.count, 0);
  assert.equal(report.newOpportunities.emptyMessage, BRIEFING_ZERO_NEW_MESSAGE);
  assert.equal(report.deadlineAlerts.closingIn3Days.length, 1);
  assert.equal(report.upcomingExams.in7Days.length, 1);
  assert.equal(report.personalizedOpportunities.eceMatches.length, 1);
  assert.equal(nextActionableDate(sampleOpp, '2026-12-22')?.date, '2026-12-24');
});

test('keyless official ATS and portal verifiers enforce India/Remote, entry-level, and strict date grounding', () => {
  assert.equal(isEligibleIndiaOrRemoteLocation('Bangalore, IND'), true);
  assert.equal(isEligibleIndiaOrRemoteLocation('Home based - Worldwide'), true);
  assert.equal(isEligibleIndiaOrRemoteLocation('Remote - USA'), false);
  assert.equal(isEligibleIndiaOrRemoteLocation('Remote - Brazil'), false);

  assert.equal(normalizeHumanDateToIso('12 Jan 2027'), '2027-01-12');
  assert.equal(normalizeHumanDateToIso('March 15, 2027'), '2027-03-15');
  assert.equal(normalizeHumanDateToIso('11/02/2027'), '2027-02-11');

  const dates = extractDatesFromText(
    'Applications open on 8 Jan 2027 and last date to apply is 7 Feb 2027. Written exam date 14 Mar 2027.'
  );
  assert.equal(dates.openDate, '2027-01-08');
  assert.equal(dates.deadline, '2027-02-07');
  assert.equal(dates.examDate, '2027-03-14');

  // Accepts verified India technical winter intern role
  const acceptedIntern = verifyOfficialAtsPosting({
    organization: 'Rubrik',
    title: 'Software Engineer (CPD) - Winter Intern',
    location: 'Bangalore',
    descriptionText: 'B.Tech in CS/ECE/EE pursuing graduation. Stipend Rs. 1,00,000/month. Strong C++ / systems skills.',
    applyUrl: 'https://boards.greenhouse.io/rubrik/jobs/12345',
    officialHomeDomain: 'rubrik.com',
  });
  assert.ok(acceptedIntern);
  assert.equal(acceptedIntern.category, 'internship');
  assert.equal(acceptedIntern.verification_status, 'verified');

  // Rejects senior/3+ yrs/sales/US-remote roles so junk never pollutes the dashboard
  const rejectedSenior = verifyOfficialAtsPosting({
    organization: 'Stripe',
    title: 'Software Engineer, Core Technology',
    location: 'Bengaluru',
    descriptionText: 'We require 4+ years of industry experience building distributed systems.',
    applyUrl: 'https://boards.greenhouse.io/stripe/jobs/999',
    officialHomeDomain: 'stripe.com',
  });
  assert.equal(rejectedSenior, null);

  const rejectedSales = verifyOfficialAtsPosting({
    organization: 'Canonical',
    title: 'Embedded Devices Software Solution Sales',
    location: 'Home based - Worldwide',
    descriptionText: 'Enterprise Linux sales engineer role.',
    applyUrl: 'https://boards.greenhouse.io/canonical/jobs/888',
    officialHomeDomain: 'canonical.com',
  });
  assert.equal(rejectedSales, null);
});

test('primary discovery prioritizes govt, open source, and pg entrance portals ahead of secondary jobs', () => {
  assert.equal(isPrimaryCategory('government_job'), true);
  assert.equal(isPrimaryCategory('open_source'), true);
  assert.equal(isPrimaryCategory('pg_entrance'), true);
  assert.equal(isPrimaryCategory('psu'), true);
  assert.equal(isPrimaryCategory('full_time'), false);
  assert.equal(isPrimaryCategory('internship'), false);

  assert.ok(OFFICIAL_PORTAL_FEEDS.some((f) => f.category === 'government_job' && f.url.includes('upsc.gov.in')));
  assert.ok(OFFICIAL_PORTAL_FEEDS.some((f) => f.category === 'pg_entrance' && f.url.includes('gate2027.iitm.ac.in')));
  assert.ok(OFFICIAL_PORTAL_FEEDS.some((f) => f.kind === 'gsoc_api'));

  const gsocVerified = verifyGsocProgramPayload(
    {
      name: '2027',
      slug: '2027',
      phase: 'program_announce',
      milestones: [
        { name: 'contributor_proposals_open', datetime: '2027-03-15T18:00:00Z' },
        { name: 'proposal_deadline', datetime: '2027-03-30T18:00:00Z' },
        { name: 'project_work_start', datetime: '2027-05-24T18:00:00Z' },
        { name: 'program_end', datetime: '2027-11-10T18:00:00Z' },
      ],
    },
    'https://summerofcode.withgoogle.com/api/program/2027/'
  );
  assert.ok(gsocVerified);
  assert.equal(gsocVerified.title, 'Google Summer of Code (GSoC) 2027');
  assert.equal(gsocVerified.category, 'open_source');
  assert.equal(gsocVerified.application_open_date, '2027-03-15');
  assert.equal(gsocVerified.application_deadline, '2027-03-30');
  assert.equal(gsocVerified.dates_verified, true);

  const samplePortalHtml = `
    <header><nav><a href="/apply">Apply Online</a><a href="/centers">Exam Centers</a></nav></header>
    <main>
      <a href="/Shortlist2026.html">Advt No. ISRO:ICRB:03:2026 candidates shortlisted for interview Read More</a>
      <a href="/events">OpenSSF Events Calendar 2027</a>
      <tr><td><a href="/Advt2027.pdf">View Exam Details Advt No. ISRO:ICRB:01:2027 Scientist Engineer Electronics Recruitment Read More</a></td><td>Last date 15th Feb 2027</td></tr>
      <a href="/schedule.html">GATE 2027 Examination Schedule and Notification Details</a>
    </main>
  `;
  const links = extractPortalNoticeLinks('https://www.isro.gov.in/Careers.html', samplePortalHtml);
  assert.equal(links.length, 2);
  assert.equal(links[0].url, 'https://www.isro.gov.in/Advt2027.pdf');
  assert.equal(links[0].label, 'Advt No. ISRO:ICRB:01:2027 Scientist Engineer Electronics Recruitment');
  assert.match(links[0].context, /15th Feb 2027/);

  assert.equal(normalizeHumanDateToIso('10th November 2026'), '2026-11-10');
  assert.equal(normalizeHumanDateToIso('12 th October 2026'), '2026-10-12');
  const ordinalDates = extractDatesFromText(
    'Submission valid till 15th Feb 2027. Candidates must complete degree requirements latest by June 15, 2027. Commencement of examination 28th Mar 2027.'
  );
  assert.equal(ordinalDates.deadline, '2027-02-15');
  assert.equal(ordinalDates.examDate, '2027-03-28');

  const degreeOnlyDates = extractDatesFromText(
    'Candidates must complete all degree requirements latest by June 15, 2027. The internship runs from Dec 7, 2026 to March 8, 2027.'
  );
  assert.equal(degreeOnlyDates.deadline, null);

  const pdfPayload = zlib.deflateSync(Buffer.from('BT (NABARD Grade A Recruitment 2027 Last date 18th Feb 2027) Tj ET', 'latin1'));
  const syntheticPdf = Buffer.concat([Buffer.from('stream\n', 'latin1'), pdfPayload, Buffer.from('\nendstream', 'latin1')]);
  const extractedPdfText = extractPdfTextFromBuffer(syntheticPdf);
  assert.match(extractedPdfText, /NABARD Grade A/);

  const verifiedWithContext = deterministicVerifyPortalNotice({
    url: 'https://www.isro.gov.in/Advt2027.pdf',
    category: 'psu',
    subcategory: 'Central R&D',
    organization: 'ISRO',
    title: links[0].label,
    pageText: 'Official PDF notice reachable at https://www.isro.gov.in/Advt2027.pdf.',
    contextText: `${links[0].label} — Last date to apply 15th Feb 2027`,
  });
  assert.ok(verifiedWithContext);
  assert.equal(verifiedWithContext.application_deadline, '2027-02-15');
  assert.equal(verifiedWithContext.verification_status, 'verified');

  const rejectedExpiredNotice = deterministicVerifyPortalNotice({
    url: 'https://gate2027.iitm.ac.in/rej_app_list',
    category: 'pg_entrance',
    subcategory: 'M.Tech',
    organization: 'IIT Madras',
    title: 'GATE 2027 Rejected Applications',
    pageText: 'List of rejected applications last date 14 Nov 2026.',
  });
  assert.equal(rejectedExpiredNotice, null);

  // Guard against multi-post portals stamping unrelated/2026 cycle dates onto awaiting_notification rows
  assert.equal(
    shouldApplyKeylessDateUpdate(
      {
        title: 'ESIC Social Security Officer (SSO) & Graduate Posts 2027',
        cycle_year: '2027',
        application_deadline: null,
        verification_status: 'awaiting_notification',
      },
      { deadline: '2026-12-29', isTentative: false, evidenceQuote: 'Contractual Nurse Recruitment Last date 29 Dec 2026' },
      'ESIC Recruitments Contractual Nurse Recruitment Last date 29 Dec 2026',
      '2026-12-29'
    ),
    false
  );
  assert.equal(
    shouldApplyKeylessDateUpdate(
      {
        title: 'Season of KDE 2027',
        cycle_year: '2027',
        application_deadline: null,
        verification_status: 'awaiting_notification',
      },
      { deadline: '2027-01-14', isTentative: false, evidenceQuote: 'Season of KDE 2026 cycle Last date 14 Jan' },
      'Season of KDE 2026 cycle Last date 14 Jan',
      '2026-12-29'
    ),
    false
  );
});
