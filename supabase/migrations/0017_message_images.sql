-- ============================================================================
-- 1. Photos in inquiry messages.
-- 2. Remember when a listing first went live, so its host gets one
--    "your listing is up" email rather than one per publish toggle.
--
-- Written to be re-runnable.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Photos in messages
--
-- A message stores image ids only. The file is always
-- message-images/<inquiry_id>/<image_id>.jpg, so a message can never point at
-- a photo from someone else's conversation.
-- ---------------------------------------------------------------------------
alter table public.messages
  add column if not exists image_ids uuid[] not null default '{}';

-- Text is optional once there is a photo.
alter table public.messages drop constraint if exists messages_body_check;
alter table public.messages drop constraint if exists messages_not_empty;
alter table public.messages add constraint messages_not_empty
  check (length(trim(body)) > 0 or cardinality(image_ids) > 0);
alter table public.messages drop constraint if exists messages_image_limit;
alter table public.messages add constraint messages_image_limit
  check (cardinality(image_ids) <= 5);

-- The update policy exists for read receipts, but it covered every column, so
-- either party could have rewritten the other's message through the API.
revoke update on public.messages from anon, authenticated;
grant update (read_at) on public.messages to authenticated;

-- Private bucket. The app re-encodes every photo to JPEG before uploading.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('message-images', 'message-images', false, 5242880, array['image/jpeg'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "message images readable by parties" on storage.objects;
create policy "message images readable by parties"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'message-images'
    and exists (
      select 1 from public.inquiries i
       where i.id::text = (storage.foldername(name))[1]
         and (i.tenant_id = auth.uid() or i.owner_id = auth.uid())
    )
  );

drop policy if exists "message images uploaded by parties" on storage.objects;
create policy "message images uploaded by parties"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'message-images'
    and exists (
      select 1 from public.inquiries i
       where i.id::text = (storage.foldername(name))[1]
         and (i.tenant_id = auth.uid() or i.owner_id = auth.uid())
    )
  );

-- ---------------------------------------------------------------------------
-- 2. First publish
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'properties'
       and column_name = 'first_published_at'
  ) then
    alter table public.properties add column first_published_at timestamptz;
    -- Listings that are already up don't get a "just registered" email later.
    update public.properties set first_published_at = created_at where is_published;
  end if;
end;
$$;

comment on column public.properties.first_published_at is
  'When the current host first put the listing live. Cleared on deletion.';
