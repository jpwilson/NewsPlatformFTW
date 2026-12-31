-- Plans and trials, one row per account that has ever had one. No row = Free.
-- Only the server (service_role) can read or write it. Purely additive.
-- The API runs without this table: nobody is refused, and trials answer 503.
begin;
set local lock_timeout = '5s';

create table if not exists public.account_plans (
  user_id integer primary key references public.users(id) on delete cascade,
  plan text not null default 'free' check (plan in ('free', 'pro', 'agency')),
  source text not null default 'none' check (source in ('none', 'trial', 'manual', 'stripe')),
  ends_at timestamptz,            -- null = no end
  trial_started_at timestamptz,   -- never cleared: one trial per account
  trial_weeks smallint,
  active_channel_id integer references public.channels(id) on delete set null,
  note text,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (source <> 'trial' or ends_at is not null)
);

alter table public.account_plans enable row level security;
revoke all on public.account_plans from public, anon, authenticated;
grant all on public.account_plans to service_role;

commit;
notify pgrst, 'reload schema';
