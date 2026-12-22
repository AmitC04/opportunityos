-- OpportunityOS: private single-user schema. Run in Supabase SQL Editor.
create extension if not exists pgcrypto;

create table if not exists public.opportunities (
  id uuid primary key default gen_random_uuid(),
  dedupe_key text unique,
  title text not null,
  category text not null check (category in ('government_job','psu','pg_entrance','open_source','internship','full_time','scholarship','research','fellowship')),
  subcategory text,
  organization text,
  cycle_year text,
  summary text,
  eligibility_summary text,
  eligibility_criteria text,
  branch_eligibility text,
  graduation_year_eligibility text,
  location_mode text,
  physical_test_required boolean not null default false,
  source_url text not null,
  official_notification_url text,
  official_application_url text,
  source_research_link text,
  source_domain text not null,
  application_open_date date,
  application_deadline date,
  exam_date date,
  result_date date,
  programme_start_date date,
  programme_end_date date,
  date_notes text,
  date_status text not null default 'unannounced' check (date_status in ('confirmed','tentative','expected','unannounced')),
  dates_verified boolean not null default false,
  verification_status text not null default 'needs_review' check (verification_status in ('verified','tentative','awaiting_notification','needs_review','closed')),
  user_status text not null default 'not_reviewed' check (user_status in ('not_reviewed','interested','applied','not_interested','completed')),
  next_reminder_date date,
  confidence numeric(4,3),
  profile_fit_verified boolean not null default false,
  compensation text,
  evidence jsonb not null default '[]'::jsonb,
  discovered_at timestamptz not null default now(),
  last_verified_at timestamptz,
  last_reminded_at timestamptz,
  reminder_state jsonb not null default '{}'::jsonb,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists opportunities_source_url_idx on public.opportunities (source_url);
create index if not exists opportunities_deadline_idx on public.opportunities (application_deadline) where archived = false;
create index if not exists opportunities_exam_idx on public.opportunities (exam_date) where archived = false;
create index if not exists opportunities_category_idx on public.opportunities (category) where archived = false;
create index if not exists opportunities_next_reminder_idx on public.opportunities (next_reminder_date) where archived = false;
create index if not exists opportunities_status_idx on public.opportunities (verification_status, user_status) where archived = false;

create table if not exists public.scan_runs (
  id uuid primary key default gen_random_uuid(),
  trigger_type text not null check (trigger_type in ('manual','scheduled','import')),
  status text not null check (status in ('running','completed','partial','failed')),
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  sources_scanned integer not null default 0,
  records_added integer not null default 0,
  records_updated integer not null default 0,
  duplicates_skipped integer not null default 0,
  failed_sources jsonb not null default '[]'::jsonb,
  error_message text,
  summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists scan_runs_started_at_idx on public.scan_runs (started_at desc);
create index if not exists scan_runs_status_started_idx on public.scan_runs (status, started_at desc);

create table if not exists public.date_changes (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid references public.opportunities(id) on delete cascade,
  old_dates jsonb not null,
  new_dates jsonb not null,
  source_url text not null,
  changed_at timestamptz not null default now()
);

create index if not exists date_changes_opportunity_id_idx on public.date_changes (opportunity_id);
create index if not exists date_changes_changed_at_idx on public.date_changes (changed_at desc);

create table if not exists public.daily_briefings (
  id uuid primary key default gen_random_uuid(),
  briefing_date date not null unique,
  generated_at timestamptz not null default now(),
  scan_run_id uuid references public.scan_runs(id) on delete set null,
  report jsonb not null,
  notification_sent_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists daily_briefings_date_idx on public.daily_briefings (briefing_date desc);
create index if not exists daily_briefings_scan_run_idx on public.daily_briefings (scan_run_id);

create table if not exists public.notification_logs (
  id uuid primary key default gen_random_uuid(),
  notification_type text not null check (notification_type in ('reminder','daily_briefing','date_change','test')),
  dedupe_key text,
  opportunity_id uuid references public.opportunities(id) on delete set null,
  channel text not null check (channel in ('web_push','email','telegram')),
  title text not null,
  body text not null,
  status text not null check (status in ('sent','failed','skipped')),
  detail text,
  sent_at timestamptz not null default now()
);

create unique index if not exists notification_logs_dedupe_uidx on public.notification_logs (dedupe_key);
create index if not exists notification_logs_sent_at_idx on public.notification_logs (sent_at desc);
create index if not exists notification_logs_opportunity_idx on public.notification_logs (opportunity_id);

create table if not exists public.push_subscriptions (
  endpoint text primary key,
  subscription jsonb not null,
  created_at timestamptz not null default now()
);

-- Only the server's service-role key accesses these tables. No public client policies are created.
alter table public.opportunities enable row level security;
alter table public.scan_runs enable row level security;
alter table public.date_changes enable row level security;
alter table public.daily_briefings enable row level security;
alter table public.notification_logs enable row level security;
alter table public.push_subscriptions enable row level security;

create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at = pg_catalog.now(); return new; end;
$$;
drop trigger if exists opportunities_set_updated_at on public.opportunities;
create trigger opportunities_set_updated_at before update on public.opportunities
for each row execute function public.set_updated_at();
