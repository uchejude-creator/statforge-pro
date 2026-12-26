-- StatForge Pro — Supabase PostgreSQL Schema
-- Run this in the Supabase SQL Editor to initialize all tables, indexes, RLS policies, and RPCs.

create extension if not exists "pgcrypto";

-- 1. Daily API-Football Response Cache
create table if not exists public.api_cache (
  id uuid primary key default gen_random_uuid(),
  cache_key text not null unique,
  endpoint text not null,
  slate_date date not null,
  payload jsonb not null,
  fetched_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create index if not exists idx_api_cache_slate_endpoint
  on public.api_cache (slate_date, endpoint);

create index if not exists idx_api_cache_expires_at
  on public.api_cache (expires_at);

-- 2. Daily API-Football Request Budget Guard (100 req/day free tier)
create table if not exists public.api_budget_log (
  budget_date date primary key,
  requests_used integer not null default 0 check (requests_used >= 0),
  daily_limit integer not null default 100 check (daily_limit > 0),
  updated_at timestamptz not null default now()
);

-- Atomic budget check + increment so concurrent requests cannot exceed daily_limit
create or replace function public.consume_api_budget(
  p_date date,
  p_limit integer default 100
)
returns table (
  allowed boolean,
  requests_used integer,
  daily_limit integer
)
language plpgsql
security definer
as $$
declare
  v_used integer;
  v_limit integer;
begin
  insert into public.api_budget_log (budget_date, requests_used, daily_limit, updated_at)
  values (p_date, 0, p_limit, now())
  on conflict (budget_date) do nothing;

  select b.requests_used, b.daily_limit
    into v_used, v_limit
  from public.api_budget_log b
  where b.budget_date = p_date
  for update;

  if v_used >= v_limit then
    return query select false, v_used, v_limit;
    return;
  end if;

  update public.api_budget_log as b
  set requests_used = b.requests_used + 1,
      updated_at = now()
  where b.budget_date = p_date
  returning b.requests_used, b.daily_limit
    into v_used, v_limit;

  return query select true, v_used, v_limit;
end;
$$;

-- 3. Persistent Daily Picks (Single, 2-Leg Combo, or No Pick)
create table if not exists public.daily_picks (
  id uuid primary key default gen_random_uuid(),
  slate_date date not null unique,
  pick_type text not null check (pick_type in ('single', 'combo', 'no_pick')),
  combined_odds numeric(6, 3),
  settled_odds numeric(6, 3),
  status text not null default 'pending' check (status in ('pending', 'won', 'lost', 'push_void')),
  clv_odds numeric(6, 3),
  clv_percent numeric(6, 2),
  summary_note text,
  alternative_picks jsonb not null default '[]'::jsonb,
  is_mock boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_daily_picks_slate_date
  on public.daily_picks (slate_date desc);

create index if not exists idx_daily_picks_status
  on public.daily_picks (status);

-- 4. Individual Pick Legs (1 for single, 2 for combo, 0 for no_pick)
create table if not exists public.pick_legs (
  id uuid primary key default gen_random_uuid(),
  pick_id uuid not null references public.daily_picks(id) on delete cascade,
  fixture_id bigint not null,
  league_id integer not null,
  league_name text not null,
  league_country text not null,
  kickoff_utc timestamptz not null,
  home_team text not null,
  away_team text not null,
  market_code text not null check (
    market_code in (
      '1X', 'X2',
      'DNB_HOME', 'DNB_AWAY',
      'OVER_1_5', 'UNDER_1_5', 'OVER_2_5', 'UNDER_2_5',
      'BTTS_YES',
      'AH_0_HOME', 'AH_0_AWAY',
      'AH_MINUS_0_5_HOME', 'AH_MINUS_0_5_AWAY'
    )
  ),
  market_label text not null,
  decimal_odds numeric(6, 3) not null,
  raw_implied_prob numeric(6, 4) not null,
  fair_implied_prob numeric(6, 4) not null,
  model_prob numeric(6, 4) not null,
  edge_percent numeric(6, 2) not null,
  confidence_score smallint not null check (confidence_score between 0 and 100),
  expected_home_goals numeric(5, 3) not null,
  expected_away_goals numeric(5, 3) not null,
  h2h_meetings_count smallint not null default 0,
  h2h_btts_rate numeric(5, 2),
  h2h_insufficient boolean not null default false,
  h2h_recent_scores jsonb not null default '[]'::jsonb,
  btts_downgraded boolean not null default false,
  news_status text not null default 'unavailable' check (
    news_status in ('verified', 'unverified_caution', 'unavailable')
  ),
  news_notes jsonb not null default '[]'::jsonb,
  leg_status text not null default 'pending' check (
    leg_status in ('pending', 'won', 'lost', 'push_void')
  ),
  final_home_goals smallint,
  final_away_goals smallint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_pick_legs_pick_id
  on public.pick_legs (pick_id);

create index if not exists idx_pick_legs_fixture_id
  on public.pick_legs (fixture_id);

-- 5. Row-Level Security (RLS)
-- All writes & reads go through Next.js server-side routes using SUPABASE_SERVICE_ROLE_KEY.
-- Enabling RLS with no anon/authenticated policies ensures zero direct browser access.
alter table public.api_cache enable row level security;
alter table public.api_budget_log enable row level security;
alter table public.daily_picks enable row level security;
alter table public.pick_legs enable row level security;
