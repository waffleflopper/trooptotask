-- ON-C1 in .agents/skills/verify-invariants/findings/onboarding-workflows.md:
-- a completed or cancelled onboarding accepts no more step changes.
-- These blocks pin today's wrong outcome: they go red when the database refuses the write.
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
FROM generate_series(301, 302) AS n;
INSERT INTO public.onboarding_templates (id, organization_id, name) VALUES (pg_temp.u(401), pg_temp.u(101), 'New Arrival');
INSERT INTO public.personnel_onboardings (id, organization_id, personnel_id, template_id, started_at, status, completed_at, cancelled_at) VALUES
  (pg_temp.u(701), pg_temp.u(101), pg_temp.u(301), pg_temp.u(401), '2029-01-01', 'completed', '2029-01-05', NULL),
  (pg_temp.u(702), pg_temp.u(101), pg_temp.u(302), pg_temp.u(401), '2029-01-01', 'cancelled', NULL, '2029-01-02T00:00:00Z');
INSERT INTO public.onboarding_step_progress (id, organization_id, onboarding_id, step_name, step_type, sort_order, completed, active, stages, current_stage) VALUES
  (pg_temp.u(801), pg_temp.u(101), pg_temp.u(701), 'Paperwork', 'checkbox', 0, true, true, NULL, NULL),
  (pg_temp.u(802), pg_temp.u(101), pg_temp.u(702), 'Packet', 'paperwork', 0, false, true, '["Drafted", "Submitted"]', 'Drafted');

SELECT pg_temp.act(1);
SET LOCAL ROLE authenticated;
SELECT lives_ok(
  $$ UPDATE public.onboarding_step_progress SET completed = false WHERE id = pg_temp.u(801) $$,
  'COUNTEREXAMPLE ON-C1: an owner unticks a step on a completed onboarding');
SELECT lives_ok(
  $$ UPDATE public.onboarding_step_progress SET current_stage = 'Submitted', completed = true WHERE id = pg_temp.u(802) $$,
  'COUNTEREXAMPLE ON-C1: an owner advances a paperwork stage on a cancelled onboarding');
RESET ROLE;
SELECT results_eq(
  $$ SELECT id, completed FROM public.onboarding_step_progress WHERE id IN (pg_temp.u(801), pg_temp.u(802)) ORDER BY id $$,
  $$ VALUES (pg_temp.u(801), false), (pg_temp.u(802), true) $$,
  'COUNTEREXAMPLE ON-C1: both closed packets now hold changed progress');
SELECT results_eq(
  $$ SELECT status FROM public.personnel_onboardings WHERE id IN (pg_temp.u(701), pg_temp.u(702)) ORDER BY id $$,
  $$ VALUES ('completed'::text), ('cancelled'::text) $$,
  'the packets stay closed while their steps change');

SELECT * FROM finish();
ROLLBACK;
