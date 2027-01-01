-- The app's database functions are called by the server only.
--
-- Changes permissions; no data and no function body is touched. The server
-- connects as service_role, which keeps EXECUTE, so the site works the same
-- before and after, and before or after any deploy. Safe to run again.
--
-- Left alone on purpose: PostGIS and other extension functions, and the
-- trigger functions sync_article_status() and sync_published_status().
begin;

-- 1. Our own functions. Ones that are not installed here (search is optional)
--    are skipped.
do $$
declare
  signature text;
  fn regprocedure;
begin
  foreach signature in array array[
    'public.add_article_reaction(integer, integer, boolean)',
    'public.update_article_reaction(integer, integer, boolean, boolean)',
    'public.remove_article_reaction(integer, integer, boolean)',
    'public.increment_article_view(integer)',
    'public.increment_article_view(integer, text)',
    'public.get_total_like_count(integer)',
    'public.get_total_dislike_count(integer)',
    'public.article_search_doc(text, text)',
    'public.search_articles(text, integer, integer)'
  ]
  loop
    fn := to_regprocedure(signature);
    if fn is not null then
      execute format('revoke execute on function %s from public, anon, authenticated', fn);
      execute format('grant execute on function %s to service_role', fn);
    end if;
  end loop;
end $$;

-- 2. Functions created from now on by postgres (the SQL editor and migrations).
--    PUBLIC gets EXECUTE from a database-wide default, which a rule for one
--    schema cannot take away, so the first line has no schema. A future
--    function that a browser or a row-level-security policy must call needs
--    its own GRANT EXECUTE. Trigger functions need none.
alter default privileges for role postgres revoke execute on functions from public;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;
alter default privileges for role postgres in schema public grant execute on functions to service_role;

commit;
notify pgrst, 'reload schema';

-- Check: every row must be false, false, true.
--   select p.oid::regprocedure as function,
--          has_function_privilege('anon', p.oid, 'execute') as anon,
--          has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
--          has_function_privilege('service_role', p.oid, 'execute') as service_role
--   from pg_proc p
--   where p.pronamespace = 'public'::regnamespace
--     and p.proname in ('add_article_reaction', 'update_article_reaction', 'remove_article_reaction',
--                       'increment_article_view', 'get_total_like_count', 'get_total_dislike_count',
--                       'article_search_doc', 'search_articles');
--
-- Undo (functions):
--   grant execute on function public.<name>(<argument types>) to public, anon, authenticated;
-- Undo (default):
--   alter default privileges for role postgres grant execute on functions to public;
--   alter default privileges for role postgres in schema public grant execute on functions to anon, authenticated;
