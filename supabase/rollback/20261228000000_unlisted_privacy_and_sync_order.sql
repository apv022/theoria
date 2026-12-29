-- Undoes migrations/20261228000000_unlisted_privacy_and_sync_order.sql. Not a migration: run it by
-- hand, in one transaction, only if that migration has to be taken back. It touches no rows.
-- Unlisted packages can then be listed through the API again. What the migration took from callers
-- without an account (its last part) stays taken: no release of the site needs it.

drop policy "Visible packages or owner can read"
  on public.packages;
create policy "Visible packages or owner can read"
  on public.packages
  for select
  to anon, authenticated
  using (
    deleted_at is null
    and (
      visibility in ('public', 'unlisted')
      or owner_id = (select auth.uid())
    )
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
          package.visibility in ('public', 'unlisted')
          or package.owner_id = (select auth.uid())
        )
    )
  );

drop policy "Owners read their package source uploads"
  on storage.objects;
create policy "Owners read their package source uploads"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'package-sources'
    and owner_id = (select auth.uid()::text)
    and (storage.foldername(name))[1] = 'packages'
    and (storage.foldername(name))[2] = (select auth.uid())::text
    and public.can_read_package_source(name)
  );

drop policy "Owners remove only unfinalized package sources"
  on storage.objects;
create policy "Owners remove only unfinalized package sources"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'package-sources'
    and owner_id = (select auth.uid()::text)
    and (storage.foldername(name))[1] = 'packages'
    and (storage.foldername(name))[2] = (select auth.uid())::text
    and not exists (
      select 1
      from public.package_versions version
      where version.source_storage_path = name
    )
  );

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
        package.visibility in ('public', 'unlisted')
        or package.owner_id = auth.uid()
      )
  );
$$;

create or replace function public.sync_touch_record()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.owner_id = old.owner_id;
  new.category = old.category;
  new.stable_id = old.stable_id;
  new.created_at = old.created_at;
  new.updated_at = now();
  new.sync_cursor = nextval('public.sync_cursor_sequence'::regclass);
  return new;
end;
$$;

drop trigger sync_records_touch on public.sync_records;
create trigger sync_records_touch
  before update on public.sync_records
  for each row execute function public.sync_touch_record();

drop function public.package_by_address(text, uuid);
drop function public.package_versions_by_address(uuid);
drop function public.is_published_source(text);
