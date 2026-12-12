BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

INSERT INTO auth.users (id, email, aud, role, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
VALUES
 ('10000000-0000-4000-8000-000000000301', 'revoke-target@example.test', 'authenticated', 'authenticated', '{}', '{}', now(), now()),
 ('10000000-0000-4000-8000-000000000302', 'revoke-bystander@example.test', 'authenticated', 'authenticated', '{}', '{}', now(), now());
INSERT INTO auth.sessions (id, user_id, created_at, updated_at)
VALUES
 ('20000000-0000-4000-8000-000000000301', '10000000-0000-4000-8000-000000000301', now(), now()),
 ('20000000-0000-4000-8000-000000000302', '10000000-0000-4000-8000-000000000301', now(), now()),
 ('20000000-0000-4000-8000-000000000303', '10000000-0000-4000-8000-000000000302', now(), now());
INSERT INTO auth.refresh_tokens (token, user_id, session_id)
VALUES
 ('revoke-target-token', '10000000-0000-4000-8000-000000000301', '20000000-0000-4000-8000-000000000301'),
 ('revoke-bystander-token', '10000000-0000-4000-8000-000000000302', '20000000-0000-4000-8000-000000000303');

SELECT ok(NOT has_function_privilege('anon', 'public.revoke_user_sessions(uuid)', 'EXECUTE'), 'anonymous cannot revoke sessions');
SELECT ok(NOT has_function_privilege('authenticated', 'public.revoke_user_sessions(uuid)', 'EXECUTE'), 'a signed-in member cannot revoke sessions');
SELECT ok(has_function_privilege('service_role', 'public.revoke_user_sessions(uuid)', 'EXECUTE'), 'the server can revoke sessions');
SELECT is((SELECT proconfig FROM pg_proc WHERE oid = 'public.revoke_user_sessions(uuid)'::regprocedure), ARRAY['search_path=""'], 'definer has an empty search path');

SET LOCAL ROLE anon;
SELECT throws_ok($$SELECT public.revoke_user_sessions('10000000-0000-4000-8000-000000000301')$$, '42501', NULL, 'anonymous execution denied');
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"10000000-0000-4000-8000-000000000301","role":"authenticated"}', true);
SELECT throws_ok($$SELECT public.revoke_user_sessions('10000000-0000-4000-8000-000000000301')$$, '42501', NULL, 'a member cannot sign themselves or anyone out through the function');
RESET ROLE;

SET LOCAL ROLE service_role;
SELECT is(public.revoke_user_sessions('10000000-0000-4000-8000-000000000301'), 2, 'every session of the account is revoked');
SELECT is(public.revoke_user_sessions('10000000-0000-4000-8000-000000000301'), 0, 'revoking again is a no-op');
RESET ROLE;

SELECT is((SELECT count(*)::int FROM auth.sessions WHERE user_id = '10000000-0000-4000-8000-000000000301'), 0, 'the account has no session left');
SELECT is((SELECT count(*)::int FROM auth.refresh_tokens WHERE user_id = '10000000-0000-4000-8000-000000000301'), 0, 'its refresh tokens are gone, so no session can be refreshed');
SELECT is((SELECT count(*)::int FROM auth.sessions WHERE user_id = '10000000-0000-4000-8000-000000000302'), 1, 'another account keeps its session');
SELECT is((SELECT count(*)::int FROM auth.refresh_tokens WHERE user_id = '10000000-0000-4000-8000-000000000302'), 1, 'another account keeps its refresh token');

SELECT * FROM finish();
ROLLBACK;
