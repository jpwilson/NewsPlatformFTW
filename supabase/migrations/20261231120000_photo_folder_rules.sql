-- article-images: signed-in people may add and delete files only in their own
-- folder. Two older rules without the folder check are removed; the rules that
-- have it ("insert policy qt2lnz_0", "delete policy qt2lnz_0") stay.
-- The server uses the service key and is not affected. Reading is unchanged.
begin;
set local lock_timeout = '5s';
drop policy if exists "delete" on storage.objects;
drop policy if exists "insert" on storage.objects;
-- Largest file stored today: 15.4 MB. Types stored today: jpeg, png, webp, avif.
update storage.buckets
   set file_size_limit = 20971520,
       allowed_mime_types = array['image/jpeg','image/png','image/gif','image/webp','image/avif']
 where id = 'article-images';
commit;
-- Undo:
-- create policy "delete" on storage.objects for delete using (bucket_id = 'article-images' and auth.role() = 'authenticated');
-- create policy "insert" on storage.objects for insert with check (bucket_id = 'article-images' and auth.role() = 'authenticated');
-- update storage.buckets set file_size_limit = null, allowed_mime_types = null where id = 'article-images';
