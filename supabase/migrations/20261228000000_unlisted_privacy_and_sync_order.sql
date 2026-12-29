-- 1. "Unlisted" means that someone needs the address. Until now anyone could ask the API for every
--    unlisted package at once, because the row policy allowed reading them all. Now a list only
--    holds public packages and one's own, and an unlisted package is given to those who name it.
-- 2. Source archives of unlisted packages can be downloaded but no longer listed.
-- 3. An owner can read, and so remove, an upload that was never published. A finalized source of a
--    deleted repository can't be removed.
-- 4. Sync records of one account get their cursor in the order in which they are committed. Two
--    devices writing at the same moment could otherwise make a third skip a record.
-- 5. Functions that need an account can't be called without one.
--
-- Deploy the site first. It works with and without this migration; the release before it doesn't
-- know the new functions and would show "not found" for unlisted packages.
-- To undo: supabase/rollback/20261228000000_unlisted_privacy_and_sync_order.sql

drop policy "Visible packages or owner can read" on public.packages;
create policy "Visible packages or owner can read"
  on public.packages
  for select
  to anon, authenticated
  using (
    deleted_at is null
    and (visibility = 'public' or owner_id = (select auth.uid()))
  );

drop policy "Visible package versions or owner can read"
  on public.package_versions;
create policy "Visible package versions or owner can read"
  on public.package_versions
  for select
  to anon, authenticated
  using (
    exists (
      select 1
      from public.packages package
      where package.id = package_versions.package_id
        and package.deleted_at is null
        and (
          package.visibility = 'public'
          or package.owner_id = (select auth.uid())
        )
    )
  );

create function public.package_by_address(
  requested_slug text default null,
  requested_id uuid default null
)
returns setof public.packages
language sql
stable
security definer
set search_path = ''
as $$
  select package.*
  from public.packages package
  where (
      package.slug = lower(trim(requested_slug))
      or package.id = requested_id
    )
    and package.deleted_at is null
    and (
      package.visibility in ('public', 'unlisted')
      or package.owner_id = auth.uid()
    )
  limit 1;
$$;

create function public.package_versions_by_address(requested_package_id uuid)
returns setof public.package_versions
language sql
stable
security definer
set search_path = ''
as $$
  select release.*
  from public.package_versions release
  join public.packages package on package.id = release.package_id
  where package.id = requested_package_id
    and package.deleted_at is null
    and (
      package.visibility in ('public', 'unlisted')
      or package.owner_id = auth.uid()
    )
  order by release.published_at desc;
$$;

revoke all on function public.package_by_address(text, uuid) from public;
revoke all on function public.package_versions_by_address(uuid) from public;
grant execute on function public.package_by_address(text, uuid)
  to anon, authenticated;
grant execute on function public.package_versions_by_address(uuid)
  to anon, authenticated;

create or replace function public.can_read_package_source(object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.package_versions version
    join public.packages package on package.id = version.package_id
    where version.source_storage_path = object_name
      and package.deleted_at is null
      and (
        package.visibility = 'public'
        or package.owner_id = auth.uid()
        or (
          package.visibility = 'unlisted'
          -- Supabase Storage names what it is doing. Listing a folder is not knowing the address.
          and coalesce(current_setting('storage.operation', true), '')
            not like '%list%'
        )
      )
  );
$$;

create function public.is_published_source(object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.package_versions version
    where version.source_storage_path = object_name
  );
$$;
revoke all on function public.is_published_source(text) from public, anon;
grant execute on function public.is_published_source(text) to authenticated;

drop policy "Owners read their package source uploads" on storage.objects;
create policy "Owners read their package source uploads"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'package-sources'
    and owner_id = (select auth.uid()::text)
    and (storage.foldername(name))[1] = 'packages'
    and (storage.foldername(name))[2] = (select auth.uid())::text
    and (
      public.can_read_package_source(name)
      or not public.is_published_source(name)
    )
  );

drop policy "Owners remove only unfinalized package sources" on storage.objects;
create policy "Owners remove only unfinalized package sources"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'package-sources'
    and owner_id = (select auth.uid()::text)
    and (storage.foldername(name))[1] = 'packages'
    and (storage.foldername(name))[2] = (select auth.uid())::text
    and not public.is_published_source(name)
  );

create or replace function public.sync_touch_record()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    new.owner_id = old.owner_id;
    new.category = old.category;
    new.stable_id = old.stable_id;
    new.created_at = old.created_at;
    new.updated_at = now();
  end if;
  -- Held until the end of the transaction, so the next number is given out after this commit.
  perform pg_advisory_xact_lock(
    hashtextextended('sync:' || new.owner_id::text, 0)
  );
  new.sync_cursor = nextval('public.sync_cursor_sequence'::regclass);
  return new;
end;
$$;

drop trigger sync_records_touch on public.sync_records;
create trigger sync_records_touch
  before insert or update on public.sync_records
  for each row execute function public.sync_touch_record();

revoke execute on function public.package_slug_available(text, uuid) from anon;
revoke execute on function public.package_version_available(uuid, text) from anon;
revoke execute on function public.publish_package_version(
  uuid, text, text, text, text, text, text, text, text, text, jsonb, jsonb,
  text, bigint, uuid, uuid
) from anon;
-- The older form with fewer arguments is still there for open pages of an earlier release.
revoke execute on function public.publish_package_version(
  uuid, text, text, text, text, text, text, text, text, text, jsonb, jsonb, text
) from anon;
revoke execute on function public.set_package_star(uuid, boolean) from anon;
revoke execute on function public.repository_starred_package_ids(
  integer, integer
) from anon;
revoke execute on function public.sync_register_device(uuid, text, boolean)
  from anon;
revoke execute on function public.sync_apply_record(
  text, text, integer, integer, integer, text, jsonb, text, boolean, uuid, text
) from anon;
revoke execute on function public.sync_register_blob(
  text, text, text, bigint, text
) from anon;
