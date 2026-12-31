begin;

create extension if not exists pgtap with schema extensions;
select plan(25);

insert into auth.users (id, email, raw_user_meta_data)
values
  ('10000000-0000-0000-0000-000000000001', 'owner@example.test',
    '{"handle":"owner_one"}'),
  ('20000000-0000-0000-0000-000000000002', 'other@example.test',
    '{"handle":"other_two"}');

insert into public.packages (id, owner_id, slug, title, visibility)
values
  ('aaaaaaaa-0000-4000-8000-000000000001',
    '10000000-0000-0000-0000-000000000001', 'open-course', 'Open', 'public'),
  ('bbbbbbbb-0000-4000-8000-000000000002',
    '10000000-0000-0000-0000-000000000001', 'hidden-course', 'Hidden', 'unlisted'),
  ('cccccccc-0000-4000-8000-000000000003',
    '10000000-0000-0000-0000-000000000001', 'secret-course', 'Secret', 'private');
insert into public.package_versions (
  package_id, version, mcf_version, package_kind, source_storage_path,
  source_checksum, manifest_summary, validation_summary
)
select
  package.id, '1.0.0', '1.1', 'course',
  'packages/' || package.owner_id || '/' || package.id || '/1.0.0/'
    || repeat(left(package.id::text, 1), 64) || '.mcf.zip',
  repeat(left(package.id::text, 1), 64), '{}', '{"state":"valid"}'
from public.packages package;
insert into storage.objects (bucket_id, name, owner_id)
select 'package-sources', source_storage_path,
  '10000000-0000-0000-0000-000000000001'
from public.package_versions;
insert into storage.objects (bucket_id, name, owner_id)
values ('package-sources',
  'packages/10000000-0000-0000-0000-000000000001/dddddddd-0000-4000-8000-000000000004/1.0.0/'
    || repeat('d', 64) || '.mcf.zip',
  '10000000-0000-0000-0000-000000000001');

-- Someone without an account.
set local role anon;
select results_eq('select slug from public.packages',
  array['open-course'::text], 'a list has no unlisted packages');
select results_eq(
  $$select slug from public.package_by_address('Hidden-Course ')$$,
  array['hidden-course'::text], 'an unlisted package opens by its address');
select results_eq(
  $$select version from public.package_versions_by_address(
    'bbbbbbbb-0000-4000-8000-000000000002')$$,
  array['1.0.0'::text], 'and so do its versions');
select is_empty(
  $$select * from public.package_by_address('secret-course')$$,
  'a private package does not open by its address');
select is_empty(
  $$select * from public.package_by_address(
    null, 'cccccccc-0000-4000-8000-000000000003')$$,
  'nor by its id');
select is_empty(
  $$select * from public.package_versions_by_address(
    'cccccccc-0000-4000-8000-000000000003')$$,
  'nor do its versions');
select is_empty('select * from public.package_by_address()',
  'naming nothing gives nothing');
select set_config('storage.operation', 'storage.object.list', true);
select results_eq('select count(*) from storage.objects',
  array[1::bigint], 'only public sources can be listed');
select set_config('storage.operation', 'storage.object.get_authenticated', true);
select results_eq('select count(*) from storage.objects',
  array[2::bigint], 'an unlisted source can be downloaded, a private one not');
select throws_ok(
  $$select public.package_slug_available('secret-course')$$,
  '42501', null, 'names in use can not be probed without an account');
select throws_ok(
  $$select * from public.sync_register_device(gen_random_uuid(), 'x', true)$$,
  '42501', null, 'sync needs an account');

-- Another account.
set local role authenticated;
select set_config('request.jwt.claim.sub',
  '20000000-0000-0000-0000-000000000002', true);
select results_eq('select slug from public.packages',
  array['open-course'::text], 'another account can not list them either');
select is_empty(
  $$select * from public.package_by_address('secret-course')$$,
  'another account can not open a private package');
select results_eq(
  $$select star_count from public.set_package_star(
    'bbbbbbbb-0000-4000-8000-000000000002', true)$$,
  array[1::bigint], 'an unlisted package can still be starred');
select results_eq(
  'select package_id from public.repository_starred_package_ids(12, 0)',
  array['bbbbbbbb-0000-4000-8000-000000000002'::uuid],
  'and stays among the stars');

-- The owner.
select set_config('request.jwt.claim.sub',
  '10000000-0000-0000-0000-000000000001', true);
select results_eq('select count(*) from public.packages',
  array[3::bigint], 'owners list all their packages');
select results_eq(
  $$select slug from public.package_by_address('secret-course')$$,
  array['secret-course'::text], 'owners open their private packages');
select results_eq(
  $$select count(*) from storage.objects where name like '%/dddddddd-%'$$,
  array[1::bigint], 'owners see an upload that was never published');
select lives_ok(
  $$select * from public.soft_delete_package(
    'aaaaaaaa-0000-4000-8000-000000000001')$$,
  'owners delete a repository');
reset role;
select set_config('storage.allow_delete_query', 'true', true);
set local role authenticated;
select set_config('request.jwt.claim.sub',
  '10000000-0000-0000-0000-000000000001', true);
delete from storage.objects;
reset role;
select results_eq('select count(*) from storage.objects',
  array[3::bigint], 'only the unpublished upload can be removed');

-- Cursors.
set local role authenticated;
select lives_ok(
  $$select public.sync_register_device(
    '99999999-0000-4000-8000-000000000001', 'Laptop', true)$$,
  'a device registers');
select lives_ok(
  $test$do $do$ begin
      perform public.sync_apply_record(
        'progress', 'one', 0, 1, 0, null, '{}', 'available', false,
        '99999999-0000-4000-8000-000000000001', 'op-1');
      perform public.sync_apply_record(
        'progress', 'two', 0, 1, 0, null, '{}', 'available', false,
        '99999999-0000-4000-8000-000000000001', 'op-2');
    end $do$$test$,
  'two new records are stored');
select results_eq(
  $$select revision from public.sync_apply_record(
      'progress', 'one', 1, 1, 0, null, '{}', 'available', false,
      '99999999-0000-4000-8000-000000000001', 'op-3')$$,
  array[2], 'the first one changes');
select results_eq(
  $$select stable_id from public.sync_records order by sync_cursor desc limit 1$$,
  array['one'::text], 'and moves behind the other one');

select is_empty(
  $$select p.oid::regprocedure::text from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('publish_package_version', 'soft_delete_package',
        'set_package_star', 'repository_starred_package_ids',
        'package_slug_available', 'package_version_available',
        'sync_register_device', 'sync_apply_record', 'sync_register_blob',
        'is_published_source')
      and has_function_privilege('anon', p.oid, 'execute')$$,
  'no form of a function that needs an account runs without one');

select * from finish();
rollback;
