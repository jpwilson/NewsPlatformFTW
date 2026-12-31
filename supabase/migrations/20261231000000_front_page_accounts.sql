-- Accounts whose channels the front page lists, as edited in Admin -> Homepage.
-- Null: the built-in list (REVIEWED_USER_IDS in api/_lib/feed.js). Empty:
-- everyone's. The site works without this column; only editing needs it.
-- Additive; safe to re-run.
alter table public.homepage_settings
  add column if not exists front_page_user_ids integer[];
