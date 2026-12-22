export const CATEGORIES = [
  'government_job',
  'psu',
  'pg_entrance',
  'open_source',
  'fellowship',
  'internship',
  'full_time',
  'scholarship',
  'research',
] as const;

export type Category = typeof CATEGORIES[number];

export const DATE_STATUSES = ['confirmed', 'tentative', 'expected', 'unannounced'] as const;
export type DateStatus = typeof DATE_STATUSES[number];

export const VERIFICATION_STATUSES = [
  'verified',
  'tentative',
  'awaiting_notification',
  'needs_review',
  'closed',
] as const;
export type VerificationStatus = typeof VERIFICATION_STATUSES[number];

export const USER_STATUSES = [
  'not_reviewed',
  'interested',
  'applied',
  'not_interested',
  'completed',
] as const;
export type UserStatus = typeof USER_STATUSES[number];

export const CANDIDATE_PROFILE = {
  degree: 'B.Tech Electronics and Communication Engineering (ECE)',
  graduationYear: 2027,
  institution: 'SRM Institute of Science and Technology',
  locationPreference: 'All India / Remote',
  minFullTimeLpa: 10,
  minInternshipMonthlyInr: 15000,
  interests: [
    'Software Engineering (SDE)',
    'Full Stack Development',
    'AI / ML',
    'Data Analytics',
    'Research Internships',
    'ECE / Embedded / Core Technical',
    'Government Technical & Officer Roles',
    'PG Entrance (M.Tech / MS / MBA / MSc)',
    'Open Source & Fellowships',
  ],
  excludePhysicalTests: true,
} as const;

export type Opportunity = {
  id: string;
  dedupe_key: string | null;
  title: string;
  category: Category;
  subcategory: string | null;
  organization: string | null;
  cycle_year: string | null;
  summary: string | null;
  eligibility_summary: string | null;
  eligibility_criteria: string | null;
  branch_eligibility: string | null;
  graduation_year_eligibility: string | null;
  location_mode: string | null;
  physical_test_required: boolean;
  source_url: string;
  official_notification_url: string | null;
  official_application_url: string | null;
  source_research_link: string | null;
  source_domain: string;
  application_open_date: string | null;
  application_deadline: string | null;
  exam_date: string | null;
  result_date: string | null;
  programme_start_date: string | null;
  programme_end_date: string | null;
  date_notes: string | null;
  date_status: DateStatus;
  dates_verified: boolean;
  verification_status: VerificationStatus;
  user_status: UserStatus;
  next_reminder_date: string | null;
  confidence: number | null;
  profile_fit_verified: boolean;
  compensation: string | null;
  evidence: Array<{ field: string; quote: string }> | null;
  discovered_at: string;
  last_verified_at: string | null;
  last_reminded_at: string | null;
  reminder_state: Record<string, string> | null;
  archived: boolean;
  created_at?: string;
  updated_at?: string;
};

export type ScanRun = {
  id: string;
  trigger_type: 'manual' | 'scheduled' | 'import';
  status: 'running' | 'completed' | 'partial' | 'failed';
  started_at: string;
  completed_at: string | null;
  sources_scanned: number;
  records_added: number;
  records_updated: number;
  duplicates_skipped: number;
  failed_sources: string[];
  error_message: string | null;
  summary: Record<string, unknown>;
};

export type DateChangeRecord = {
  id: string;
  opportunity_id: string | null;
  old_dates: Record<string, string | null>;
  new_dates: Record<string, string | null>;
  source_url: string;
  changed_at: string;
  opportunity_title?: string;
};

export type NotificationLogRecord = {
  id: string;
  notification_type: 'reminder' | 'daily_briefing' | 'date_change' | 'test';
  dedupe_key: string | null;
  opportunity_id: string | null;
  channel: 'web_push' | 'email' | 'telegram';
  title: string;
  body: string;
  status: 'sent' | 'failed' | 'skipped';
  detail: string | null;
  sent_at: string;
};

export type BriefingOpportunityRef = {
  id: string;
  title: string;
  organization: string | null;
  category: Category;
  subcategory: string | null;
  application_open_date: string | null;
  application_deadline: string | null;
  exam_date: string | null;
  official_application_url: string | null;
  source_url: string;
  branch_eligibility: string | null;
  graduation_year_eligibility: string | null;
  verification_status: VerificationStatus;
  user_status: UserStatus;
  compensation: string | null;
  location_mode: string | null;
  date_notes: string | null;
  days_left?: number;
};

export type DailyBriefingReport = {
  briefingDate: string;
  generatedAt: string;
  timezone: 'Asia/Kolkata';
  newOpportunities: {
    count: number;
    emptyMessage: string | null;
    items: BriefingOpportunityRef[];
  };
  deadlineAlerts: {
    closingToday: BriefingOpportunityRef[];
    closingIn3Days: BriefingOpportunityRef[];
    closingIn7Days: BriefingOpportunityRef[];
    closingIn15Days: BriefingOpportunityRef[];
  };
  upcomingExams: {
    in7Days: BriefingOpportunityRef[];
    in15Days: BriefingOpportunityRef[];
    in30Days: BriefingOpportunityRef[];
    revisedSchedules: DateChangeRecord[];
  };
  dateChanges: DateChangeRecord[];
  personalizedOpportunities: {
    eceMatches: BriefingOpportunityRef[];
    batch2027Matches: BriefingOpportunityRef[];
    compensationMatches: BriefingOpportunityRef[];
    remoteMatches: BriefingOpportunityRef[];
    researchMatches: BriefingOpportunityRef[];
  };
  scanHealth: {
    lastSuccessfulScanAt: string | null;
    lastRunStatus: string | null;
    totalSourcesChecked: number;
    newlyDiscovered: number;
    recordsUpdated: number;
    duplicatesSkipped: number;
    failedWebsites: string[];
    awaitingVerificationCount: number;
  };
  todaysActionPlan: Array<{
    rank: number;
    urgency: 'urgent' | 'high' | 'normal';
    action: string;
    detail: string;
    opportunityId?: string;
    url?: string;
  }>;
};
