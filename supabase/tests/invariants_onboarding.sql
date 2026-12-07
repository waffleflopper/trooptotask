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
SELECT throws_ok(
  $$ UPDATE public.onboarding_step_progress SET current_stage = 'Retired' WHERE id = pg_temp.u(802) $$,
  '55000', 'This onboarding is cancelled, so its step progress can no longer change',
  'ON-C1: a stage that the step no longer lists draws the closure refusal on a closed onboarding');
SELECT throws_ok(
  $$ UPDATE public.onboarding_step_progress SET current_stage = 'Retired' WHERE id = pg_temp.u(803) $$,
  '42501', 'Onboarding progress does not match the paperwork step',
  'ON-C1: the same stage on an in-progress onboarding is refused against the step definition');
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

INSERT INTO public.personnel (id, organization_id, group_id, rank, first_name, last_name, slug) VALUES
  (pg_temp.u(304), pg_temp.u(101), pg_temp.u(201), 'SPC', 'Tied', 'Order', 'tied-order');
INSERT INTO public.onboarding_templates (id, organization_id, name) VALUES (pg_temp.u(402), pg_temp.u(101), 'Tied Order');
INSERT INTO public.onboarding_template_steps (id, organization_id, template_id, name, step_type, sort_order) VALUES
  (pg_temp.u(902), pg_temp.u(101), pg_temp.u(402), 'Tied second', 'checkbox', 2),
  (pg_temp.u(901), pg_temp.u(101), pg_temp.u(402), 'Tied first', 'checkbox', 2),
  (pg_temp.u(903), pg_temp.u(101), pg_temp.u(402), 'Third', 'checkbox', 3),
  (pg_temp.u(904), pg_temp.u(101), pg_temp.u(402), 'Last', 'checkbox', 10);
CREATE TEMPORARY TABLE tied_order (label text PRIMARY KEY, value jsonb) ON COMMIT DROP;
GRANT ALL ON tied_order TO authenticated;
CREATE FUNCTION pg_temp.returned(p_label text) RETURNS TABLE(step_name text, sort_order integer) LANGUAGE sql AS $$
  SELECT step.value->>'step_name', (step.value->>'sort_order')::integer
  FROM tied_order AS saved, jsonb_array_elements(saved.value->'steps') WITH ORDINALITY AS step(value, place)
  WHERE saved.label = p_label ORDER BY step.place
$$;
CREATE FUNCTION pg_temp.reloaded() RETURNS TABLE(step_name text, sort_order integer) LANGUAGE sql AS $$
  SELECT progress.step_name, progress.sort_order FROM public.onboarding_step_progress AS progress
  JOIN public.personnel_onboardings AS packet ON packet.id = progress.onboarding_id
  WHERE packet.personnel_id = pg_temp.u(304) ORDER BY progress.sort_order, progress.id
$$;

SELECT pg_temp.act(1);
SET LOCAL ROLE authenticated;
INSERT INTO tied_order SELECT 'start', public.start_onboarding_packet(
  pg_temp.u(101), pg_temp.u(304), pg_temp.u(402), '2029-02-01', '[]'::jsonb);
RESET ROLE;
SELECT results_eq(
  $$ SELECT * FROM pg_temp.returned('start') $$,
  $$ VALUES ('Tied first', 2), ('Tied second', 3), ('Third', 4), ('Last', 10) $$,
  'ON-C3: a start numbers tied template steps apart in template step id order and returns them in that order');
SELECT results_eq(
  $$ SELECT * FROM pg_temp.reloaded() $$, $$ SELECT * FROM pg_temp.returned('start') $$,
  'ON-C3: a reload lists the started packet in the order the start returned');

INSERT INTO public.onboarding_template_steps (id, organization_id, template_id, name, step_type, sort_order) VALUES
  (pg_temp.u(900), pg_temp.u(101), pg_temp.u(402), 'Added tie', 'checkbox', 2);
SELECT pg_temp.act(1);
SET LOCAL ROLE authenticated;
INSERT INTO tied_order SELECT 'resync', public.reconcile_onboarding_packet(pg_temp.u(101), packet.id)
FROM public.personnel_onboardings AS packet WHERE packet.personnel_id = pg_temp.u(304);
RESET ROLE;
SELECT results_eq(
  $$ SELECT * FROM pg_temp.returned('resync') $$,
  $$ VALUES ('Added tie', 2), ('Tied first', 3), ('Tied second', 4), ('Third', 5), ('Last', 10) $$,
  'ON-C3: a resync numbers tied template steps apart in template step id order and returns them in that order');
SELECT results_eq(
  $$ SELECT * FROM pg_temp.reloaded() $$, $$ SELECT * FROM pg_temp.returned('resync') $$,
  'ON-C3: a reload lists the resynced packet in the order the resync returned');
SELECT results_eq(
  $$ SELECT step_name FROM pg_temp.reloaded() $$,
  $$ SELECT name FROM public.onboarding_template_steps WHERE template_id = pg_temp.u(402) ORDER BY sort_order, id $$,
  'ON-C3: the packet lists its steps in the order of the matrix columns');

DELETE FROM public.onboarding_templates WHERE id = pg_temp.u(402);
SELECT is(
  (SELECT count(*)::integer FROM public.onboarding_step_progress AS progress
   JOIN public.personnel_onboardings AS packet ON packet.id = progress.onboarding_id
   WHERE packet.personnel_id = pg_temp.u(304) AND progress.template_step_id IS NULL),
  5, 'ON-C3: deleting the template clears every template step reference of the packet');
SELECT results_eq(
  $$ SELECT * FROM pg_temp.reloaded() $$, $$ SELECT * FROM pg_temp.returned('resync') $$,
  'ON-C3: the packet keeps its order after its template is deleted');

INSERT INTO public.personnel (id, organization_id, group_id, rank, first_name, last_name, slug) VALUES
  (pg_temp.u(305), pg_temp.u(101), pg_temp.u(201), 'SPC', 'Top', 'First', 'top-first'),
  (pg_temp.u(306), pg_temp.u(101), pg_temp.u(201), 'SPC', 'Top', 'Second', 'top-second');
INSERT INTO public.onboarding_templates (id, organization_id, name) VALUES (pg_temp.u(403), pg_temp.u(101), 'Top Of Range');
INSERT INTO public.onboarding_template_steps (id, organization_id, template_id, name, step_type, sort_order) VALUES
  (pg_temp.u(913), pg_temp.u(101), pg_temp.u(403), 'Early', 'checkbox', 5),
  (pg_temp.u(911), pg_temp.u(101), pg_temp.u(403), 'Top a', 'checkbox', 2147483646),
  (pg_temp.u(912), pg_temp.u(101), pg_temp.u(403), 'Top b', 'checkbox', 2147483646);
CREATE FUNCTION pg_temp.packet_of(p_person integer) RETURNS TABLE(step_name text, sort_order integer) LANGUAGE sql AS $$
  SELECT progress.step_name, progress.sort_order FROM public.onboarding_step_progress AS progress
  JOIN public.personnel_onboardings AS packet ON packet.id = progress.onboarding_id
  WHERE packet.personnel_id = pg_temp.u(p_person) ORDER BY progress.sort_order, progress.id
$$;

SELECT pg_temp.act(1);
SET LOCAL ROLE authenticated;
SELECT lives_ok(
  $$ SELECT public.start_onboarding_packet(pg_temp.u(101), pg_temp.u(305), pg_temp.u(403), '2029-02-01', '[]'::jsonb) $$,
  'ON-C3: a start whose tied steps end exactly at the largest integer is accepted');
RESET ROLE;
SELECT results_eq(
  $$ SELECT * FROM pg_temp.packet_of(305) $$,
  $$ VALUES ('Early', 5), ('Top a', 2147483646), ('Top b', 2147483647) $$,
  'ON-C3: that packet keeps the template positions and numbers the tie apart');

INSERT INTO public.onboarding_template_steps (id, organization_id, template_id, name, step_type, sort_order) VALUES
  (pg_temp.u(914), pg_temp.u(101), pg_temp.u(403), 'Top c', 'checkbox', 2147483646);
SELECT pg_temp.act(1);
SET LOCAL ROLE authenticated;
SELECT lives_ok(
  $$ SELECT public.reconcile_onboarding_packet(pg_temp.u(101), packet.id)
     FROM public.personnel_onboardings AS packet WHERE packet.personnel_id = pg_temp.u(305) $$,
  'ON-C3: a resync whose tied steps would pass the largest integer is accepted');
SELECT lives_ok(
  $$ SELECT public.start_onboarding_packet(pg_temp.u(101), pg_temp.u(306), pg_temp.u(403), '2029-02-01', '[]'::jsonb) $$,
  'ON-C3: a start whose tied steps would pass the largest integer is accepted');
RESET ROLE;
SELECT results_eq(
  $$ SELECT * FROM pg_temp.packet_of(305) $$,
  $$ VALUES ('Early', 0), ('Top a', 1), ('Top b', 2), ('Top c', 3) $$,
  'ON-C3: the resynced packet counts its steps from zero in template order');
SELECT results_eq(
  $$ SELECT * FROM pg_temp.packet_of(306) $$,
  $$ VALUES ('Early', 0), ('Top a', 1), ('Top b', 2), ('Top c', 3) $$,
  'ON-C3: the started packet counts its steps from zero in template order');

INSERT INTO public.onboarding_templates (id, organization_id, name) VALUES (pg_temp.u(404), pg_temp.u(101), 'Repeated Stage');
INSERT INTO public.onboarding_template_steps (id, organization_id, template_id, name, step_type, stages, sort_order) VALUES
  (pg_temp.u(915), pg_temp.u(101), pg_temp.u(404), 'Returned once', 'paperwork', '["Submitted", "Returned", "Submitted"]', 0);
SELECT pg_temp.act(1);
SET LOCAL ROLE authenticated;
SELECT is(
  public.duplicate_onboarding_template(pg_temp.u(101), pg_temp.u(404), pg_temp.u(9001)) -> 'steps' -> 0 -> 'stages',
  '["Submitted", "Returned", "Submitted"]'::jsonb,
  'ON-C2: a duplicated template keeps the repeated stage its source stored');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
