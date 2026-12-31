-- One subscription per person per channel.
--
-- DELETES rows from public.subscriptions: where a person has more than one row
-- for a channel, the oldest (lowest id) stays and the others go. Each removed
-- row is first copied to public.subscriptions_removed_duplicates (private).
-- A channel's shown subscriber total drops by the number of its removed rows.
-- Then ADDS a unique index, so the database itself refuses a second row.
--
-- Safe before or after the deploy of the code that goes with it, and safe to
-- run again. Runs in one transaction: it is applied whole or not at all.
--
-- Before: how many rows will be removed
--   select count(*) - count(distinct (user_id, channel_id)) from public.subscriptions;
begin;
set local lock_timeout = '5s';

-- Reading goes on; new subscriptions wait the moment this takes.
lock table public.subscriptions in share row exclusive mode;

create table if not exists public.subscriptions_removed_duplicates (
  id integer primary key,
  channel_id integer not null,
  user_id integer not null,
  created_at timestamptz,
  removed_at timestamptz not null default now()
);
alter table public.subscriptions_removed_duplicates enable row level security;
revoke all on public.subscriptions_removed_duplicates from public, anon, authenticated;

with removed as (
  delete from public.subscriptions s
  using public.subscriptions older
  where older.user_id = s.user_id
    and older.channel_id = s.channel_id
    and older.id < s.id
  returning s.id, s.channel_id, s.user_id, s.created_at
)
insert into public.subscriptions_removed_duplicates (id, channel_id, user_id, created_at)
select distinct id, channel_id, user_id, created_at from removed
on conflict (id) do nothing;

create unique index if not exists subscriptions_user_channel_key
  on public.subscriptions (user_id, channel_id);

commit;

-- Check (expect 0, then one row):
--   select count(*) - count(distinct (user_id, channel_id)) from public.subscriptions;
--   select indexname from pg_indexes where schemaname = 'public' and indexname = 'subscriptions_user_channel_key';
--
-- Undo:
--   drop index if exists public.subscriptions_user_channel_key;
--   insert into public.subscriptions (id, channel_id, user_id, created_at)
--     select id, channel_id, user_id, created_at from public.subscriptions_removed_duplicates
--     on conflict (id) do nothing;
--   drop table public.subscriptions_removed_duplicates;
