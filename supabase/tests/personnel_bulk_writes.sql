-- The two bulk Personnel writers run with the caller's rights and are callable only by the roles that can update personnel.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT plan(5);

SELECT is(
  (SELECT count(*) FROM pg_proc WHERE oid IN (
    'public.move_personnel_to_groups(uuid, uuid[], uuid[], uuid[])'::regprocedure,
    'public.set_personnel_field(uuid, uuid[], text, text)'::regprocedure) AND NOT prosecdef),
  2::bigint, 'both run as the caller, so row-level security and triggers decide as for a direct update');
SELECT ok(
  (SELECT bool_and(proconfig = ARRAY['search_path=""']) FROM pg_proc WHERE oid IN (
    'public.move_personnel_to_groups(uuid, uuid[], uuid[], uuid[])'::regprocedure,
    'public.set_personnel_field(uuid, uuid[], text, text)'::regprocedure)),
  'both pin an empty search path');
SELECT ok(
  NOT has_function_privilege('anon', 'public.move_personnel_to_groups(uuid, uuid[], uuid[], uuid[])', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.set_personnel_field(uuid, uuid[], text, text)', 'EXECUTE'),
  'a signed-out visitor cannot run either');
SELECT ok(
  has_function_privilege('authenticated', 'public.move_personnel_to_groups(uuid, uuid[], uuid[], uuid[])', 'EXECUTE')
  AND has_function_privilege('authenticated', 'public.set_personnel_field(uuid, uuid[], text, text)', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.move_personnel_to_groups(uuid, uuid[], uuid[], uuid[])', 'EXECUTE')
  AND has_function_privilege('service_role', 'public.set_personnel_field(uuid, uuid[], text, text)', 'EXECUTE'),
  'the roles that can update personnel can run both');
SELECT ok(
  NOT has_function_privilege('public', 'public.move_personnel_to_groups(uuid, uuid[], uuid[], uuid[])', 'EXECUTE')
  AND NOT has_function_privilege('public', 'public.set_personnel_field(uuid, uuid[], text, text)', 'EXECUTE'),
  'no other role gets them through PUBLIC');

SELECT * FROM finish();
ROLLBACK;
