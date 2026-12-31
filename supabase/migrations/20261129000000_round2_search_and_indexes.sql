-- Round 2: full-text search and feed indexes. ADDITIVE AND OPTIONAL.
--
-- NOT APPLIED BY THE BUILDERS. The director runs it by hand, one statement at
-- a time (CREATE INDEX CONCURRENTLY cannot run inside a transaction, so do not
-- paste the whole file into one transaction). The site works fully without
-- it: GET /api/search uses its "basic" engine until search_articles exists,
-- then answers with engine "fts" (it re-checks every 10 minutes).
--
-- Undo:
--   drop function if exists public.search_articles(text, int, int);
--   drop index concurrently if exists public.articles_search_idx;
--   drop function if exists public.article_search_doc(text, text);
--   drop index concurrently if exists public.articles_pub_created_idx;
--   drop index concurrently if exists public.articles_pub_channel_idx;
--   drop index concurrently if exists public.article_categories_category_idx;
--   drop index concurrently if exists public.comments_article_idx;
--
-- Why an expression index and not a generated tsvector column: articles has
-- BEFORE UPDATE triggers (sync_article_status) and view_count is updated on
-- every counted view, so a stored generated column would be recomputed and
-- rewritten on each of those updates; `select *` (used in about ten places)
-- would also start shipping the tsvector. No index on view_count either: it
-- would make every view update touch that index.

-- 1. The search document: title weighted A, body (tags included; ts_headline
--    below strips them for snippets) weighted C. IMMUTABLE so it can be indexed.
create or replace function public.article_search_doc(title text, content text)
returns tsvector
language sql immutable parallel safe
as $$
  select setweight(to_tsvector('english', coalesce(title, '')), 'A')
      || setweight(to_tsvector('english', coalesce(content, '')), 'C')
$$;

-- 2. The index (published rows only; the function's WHERE matches it).
create index concurrently if not exists articles_search_idx
  on public.articles using gin (public.article_search_doc(title, content))
  where published;

-- 3. The search function the API calls: rpc("search_articles", { q, lim, off }).
--    websearch_to_tsquery understands "quoted phrases", -exclusions and OR.
--    Rank: ts_rank_cd with length normalisation (32), boosted up to 1.5x for
--    stories from the last month or so. The newest 1,000 hits are ranked (the
--    API pages at most that far); `total` (the same on every row) counts EVERY
--    hit, so the API reports an exact count in one call. Snippets mark hits
--    with [[ ]].
create or replace function public.search_articles(q text, lim int default 20, off int default 0)
returns table (article_id int, score real, snippet text, total bigint)
language sql stable
set search_path = public, pg_temp
as $$
  with tsq as (
    select websearch_to_tsquery('english', q) as query
  ),
  hits as (
    select a.id, a.created_at,
           ts_rank_cd(public.article_search_doc(a.title, a.content), tsq.query, 32) as r
    from public.articles a, tsq
    where a.published
      and public.article_search_doc(a.title, a.content) @@ tsq.query
    order by a.created_at desc nulls last
    limit 1000
  ),
  matched as (
    select count(*) as n
    from public.articles a, tsq
    where a.published
      and public.article_search_doc(a.title, a.content) @@ tsq.query
  ),
  ranked as (
    select h.id,
           (h.r * (1 + 0.5 * exp(-extract(epoch from now() - coalesce(h.created_at, now())) / 2592000.0)))::real as s,
           (select n from matched) as total
    from hits h
    order by 2 desc, h.id desc
    limit greatest(1, least(lim, 50)) offset greatest(0, off)
  )
  select r.id,
         r.s,
         ts_headline('english', regexp_replace(a.content, '<[^>]+>', ' ', 'g'), tsq.query,
                     'MaxWords=30, MinWords=12, MaxFragments=1, StartSel="[[", StopSel="]]"'),
         r.total
  from ranked r
  join public.articles a on a.id = r.id, tsq
  order by r.s desc, r.id desc
$$;

-- Only the API (service role) may call it.
revoke all on function public.search_articles(text, int, int) from public, anon, authenticated;
grant execute on function public.search_articles(text, int, int) to service_role;

-- Make PostgREST see the new function now.
notify pgrst, 'reload schema';

-- 4. Optional feed indexes (they matter beyond about 10,000 articles).
create index concurrently if not exists articles_pub_created_idx
  on public.articles (created_at desc, id desc) where published;
create index concurrently if not exists articles_pub_channel_idx
  on public.articles (channel_id, created_at desc, id desc) where published;
create index concurrently if not exists article_categories_category_idx
  on public.article_categories (category_id, article_id);
create index concurrently if not exists comments_article_idx
  on public.comments (article_id);

-- Director's checks after applying:
--   explain analyze select * from public.search_articles('black friday');
--     -> expect a Bitmap Index Scan on articles_search_idx
--   select article_id, total, snippet from public.search_articles('strike', 5, 0);
--     -> rows with [[ ]] in the snippet and the same total on each row
--   GET https://<preview>/api/search?q=news -> "engine": "fts"
