-- OpportunityOS: private single-user schema. Run in Supabase SQL Editor.
create extension if not exists pgcrypto;

create table if not exists public.opportunities (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  category text not null check (category in ('government_job','psu','pg_entrance','open_source','internship','full_time','scholarship','research')),
  organization text,
  summary text,
  eligibility_summary text,
  source_url text not null unique,
  source_domain text not null,
  application_open_date date,
  application_deadline date,
  exam_date date,
  result_date date,
  dates_verified boolean not null default false,
  verification_status text not null default 'needs_review' check (verification_status in ('verified','date_unverified','needs_review')),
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

create index if not exists opportunities_deadline_idx on public.opportunities (application_deadline) where archived = false;
create index if not exists opportunities_exam_idx on public.opportunities (exam_date) where archived = false;
create index if not exists opportunities_category_idx on public.opportunities (category) where archived = false;

create table if not exists public.date_changes (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid references public.opportunities(id) on delete cascade,
  old_dates jsonb not null,
  new_dates jsonb not null,
  source_url text not null,
  changed_at timestamptz not null default now()
);

create table if not exists public.push_subscriptions (
  endpoint text primary key,
  subscription jsonb not null,
  created_at timestamptz not null default now()
);

-- Only the server's service-role key accesses these tables. No public client policies are created.
alter table public.opportunities enable row level security;
alter table public.date_changes enable row level security;
alter table public.push_subscriptions enable row level security;

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end;
$$;
drop trigger if exists opportunities_set_updated_at on public.opportunities;
create trigger opportunities_set_updated_at before update on public.opportunities
for each row execute function public.set_updated_at();
