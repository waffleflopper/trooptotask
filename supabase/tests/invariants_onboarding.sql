BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();
SET LOCAL TIME ZONE 'UTC';

CREATE FUNCTION pg_temp.u(n bigint) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('0c1a0000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
CREATE FUNCTION pg_temp.act(n integer) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claim.sub', pg_temp.u(n)::text, true),
    set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(n), 'role', 'authenticated')::text, true);
$$;

INSERT INTO auth.users (id, email) VALUES (pg_temp.u(1), 'invariants-onboarding@example.test');
INSERT INTO public.organizations (id, name, created_by) VALUES (pg_temp.u(101), 'Closed Packets', pg_temp.u(1));
INSERT INTO public.groups (id, organization_id, name) VALUES (pg_temp.u(201), pg_temp.u(101), 'Alpha');
INSERT INTO public.organization_memberships (
  organization_id, user_id, role, member_preset, capability_overrides, access_scope_kind, access_scope_group_ids
) VALUES (pg_temp.u(101), pg_temp.u(1), 'owner', 'editor', '{}', 'organization', ARRAY[]::uuid[]);
INSERT INTO public.personnel (id, organization_id, group_id, rank, first_name, last_name, slug)
SELECT pg_temp.u(n), pg_temp.u(101), pg_temp.u(201), 'SPC', 'Closed', 'Packet ' || n, 'closed-packet-' || n
FROM generate_series(301, 303) AS n;
INSERT INTO public.onboarding_templates (id, organization_id, name) VALUES (pg_temp.u(401), pg_temp.u(101), 'New Arrival');
INSERT INTO public.personnel_onboardings (id, organization_id, personnel_id, template_id, started_at, status, completed_at, cancelled_at) VALUES
  (pg_temp.u(701), pg_temp.u(101), pg_temp.u(301), pg_temp.u(401), '2029-01-01', 'completed', '2029-01-05', NULL),
  (pg_temp.u(702), pg_temp.u(101), pg_temp.u(302), pg_temp.u(401), '2029-01-01', 'cancelled', NULL, '2029-01-02T00:00:00Z'),
  (pg_temp.u(703), pg_temp.u(101), pg_temp.u(303), pg_temp.u(401), '2029-01-01', 'in_progress', NULL, NULL);
INSERT INTO public.onboarding_step_progress (id, organization_id, onboarding_id, step_name, step_type, sort_order, completed, active, stages, current_stage) VALUES
  (pg_temp.u(801), pg_temp.u(101), pg_temp.u(701), 'Paperwork', 'checkbox', 0, true, true, NULL, NULL),
  (pg_temp.u(802), pg_temp.u(101), pg_temp.u(702), 'Packet', 'paperwork', 0, false, true, '["Drafted", "Submitted"]', 'Drafted'),
  (pg_temp.u(803), pg_temp.u(101), pg_temp.u(703), 'Open Packet', 'paperwork', 0, false, true, '["Drafted", "Submitted", "Filed"]', 'Drafted'),
  (pg_temp.u(804), pg_temp.u(101), pg_temp.u(703), 'Open Checkbox', 'checkbox', 1, false, true, NULL, NULL),
  (pg_temp.u(805), pg_temp.u(101), pg_temp.u(701), 'Old Step', 'checkbox', 1, false, false, NULL, NULL);

SELECT pg_temp.act(1);
SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$ UPDATE public.onboarding_step_progress SET completed = false WHERE id = pg_temp.u(801) $$,
  '55000', NULL, 'ON-C1: an owner cannot untick a step on a completed onboarding');
SELECT throws_ok(
  $$ UPDATE public.onboarding_step_progress SET current_stage = 'Submitted', completed = true WHERE id = pg_temp.u(802) $$,
  '55000', 'This onboarding is cancelled, so its step progress can no longer change',
  'ON-C1: an owner cannot advance a paperwork stage on a cancelled onboarding');
SELECT throws_ok(
  $$ UPDATE public.onboarding_step_progress SET completed = true WHERE id = pg_temp.u(805) $$,
  '55000', NULL, 'ON-C1: an owner cannot tick an inactive step of a completed onboarding');
SELECT lives_ok(
  $$ UPDATE public.onboarding_step_progress SET notes = jsonb_build_array(jsonb_build_object('userId', pg_temp.u(1)::text, 'text', 'Reviewed after completion'))
     WHERE id = pg_temp.u(801) $$,
  'ON-C1: notes on a closed onboarding stay editable because they are not progress');
SELECT is(
  (SELECT notes->0->>'text' FROM public.onboarding_step_progress WHERE id = pg_temp.u(801)),
  'Reviewed after completion', 'ON-C1: the note on the closed step is saved');
SELECT lives_ok(
  $$ UPDATE public.onboarding_step_progress SET completed = true WHERE id = pg_temp.u(801) $$,
  'ON-C1: writing the value a closed step already holds changes nothing and is allowed');
SELECT lives_ok(
  $$ DELETE FROM public.onboarding_step_progress WHERE id = pg_temp.u(805) $$,
  'ON-C1: an inactive step can still be removed from a completed onboarding');
SELECT lives_ok(
  $$ UPDATE public.onboarding_step_progress SET current_stage = 'Submitted' WHERE id = pg_temp.u(803) $$,
  'ON-C1: an owner advances a paperwork stage on an in-progress onboarding');
SELECT lives_ok(
  $$ UPDATE public.onboarding_step_progress SET completed = true WHERE id = pg_temp.u(804) $$,
  'ON-C1: an owner ticks a step on an in-progress onboarding');
RESET ROLE;
SELECT is_empty(
  $$ SELECT id FROM public.onboarding_step_progress WHERE id = pg_temp.u(805) $$,
  'ON-C1: the removed inactive step is gone');
SELECT results_eq(
  $$ SELECT id, completed, current_stage FROM public.onboarding_step_progress WHERE id IN (pg_temp.u(801), pg_temp.u(802)) ORDER BY id $$,
  $$ VALUES (pg_temp.u(801), true, NULL::text), (pg_temp.u(802), false, 'Drafted'::text) $$,
  'ON-C1: both closed packets keep the progress they closed with');
SELECT results_eq(
  $$ SELECT id, completed, current_stage FROM public.onboarding_step_progress WHERE id IN (pg_temp.u(803), pg_temp.u(804)) ORDER BY id $$,
  $$ VALUES (pg_temp.u(803), false, 'Submitted'::text), (pg_temp.u(804), true, NULL::text) $$,
  'ON-C1: the in-progress packet holds the changed progress');
SELECT results_eq(
  $$ SELECT status FROM public.personnel_onboardings WHERE id IN (pg_temp.u(701), pg_temp.u(702)) ORDER BY id $$,
  $$ VALUES ('completed'::text), ('cancelled'::text) $$,
  'ON-C1: the packets stay closed');

SELECT * FROM finish();
ROLLBACK;
