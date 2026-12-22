export const CATEGORIES = ['government_job','psu','pg_entrance','open_source','internship','full_time','scholarship','research'] as const;
export type Category = typeof CATEGORIES[number];
export type Opportunity = {
  id: string; title: string; category: Category; organization: string | null; summary: string | null;
  eligibility_summary: string | null; source_url: string; source_domain: string;
  application_open_date: string | null; application_deadline: string | null; exam_date: string | null;
  result_date: string | null; dates_verified: boolean; verification_status: 'verified'|'date_unverified'|'needs_review';
  confidence: number | null; profile_fit_verified: boolean; compensation: string | null; evidence: Array<{field:string;quote:string}> | null; discovered_at: string;
  last_verified_at: string | null; last_reminded_at: string | null; reminder_state: Record<string,string> | null; archived: boolean;
};
