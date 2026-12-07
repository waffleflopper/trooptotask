BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

SELECT results_eq(
  $$SELECT (clock_timestamp() AT TIME ZONE 'UTC')::date, calendar_private.latest_local_date(clock_timestamp())$$,
  $$SELECT utc_date, cutoff FROM upgrade_fixture.invariant_dates$$,
  'the fixture and the upgrade ran on one UTC date and one cutoff, so a run that crossed 00:00 or 10:00 UTC fails here');
SELECT results_eq(
  $$SELECT id FROM public.roster_swaps WHERE organization_id = 'c4d10000-0000-4000-8000-000000000101' ORDER BY id$$,
  $$VALUES ('c4d10000-0000-4000-8000-000000000b03'::uuid), ('c4d10000-0000-4000-8000-000000000b04'::uuid)$$,
  'the upgrade retires each swap of a missing Person that could still be undone, and keeps older and whole swaps');
SELECT results_eq(
  $$SELECT id FROM public.daily_assignments
    WHERE organization_id = 'c4d10000-0000-4000-8000-000000000101' ORDER BY id$$,
  $$VALUES ('c4d10000-0000-4000-8000-000000000501'::uuid), ('c4d10000-0000-4000-8000-000000000504'::uuid),
    ('c4d10000-0000-4000-8000-000000000505'::uuid), ('c4d10000-0000-4000-8000-000000000506'::uuid),
    ('c4d10000-0000-4000-8000-000000000508'::uuid), ('c4d10000-0000-4000-8000-000000000509'::uuid)$$,
  'the upgrade removes each daily assignment after the latest date on Earth whose lane kind holds no such record, and keeps the others, including that date, past days and a Group that shares a deleted Person id');
SELECT results_eq(
  $$SELECT id, to_jsonb(a) FROM public.daily_assignments a
    WHERE organization_id = 'c4d10000-0000-4000-8000-000000000101' ORDER BY id$$,
  $$SELECT id, saved FROM upgrade_fixture.invariant_assignments_before
    WHERE id IN ('c4d10000-0000-4000-8000-000000000501', 'c4d10000-0000-4000-8000-000000000504',
      'c4d10000-0000-4000-8000-000000000505', 'c4d10000-0000-4000-8000-000000000506',
      'c4d10000-0000-4000-8000-000000000508', 'c4d10000-0000-4000-8000-000000000509') ORDER BY id$$,
  'the kept daily assignments are unchanged');
SELECT results_eq(
  $$SELECT resource_id, user_id IS NULL FROM public.audit_logs
    WHERE org_id = 'c4d10000-0000-4000-8000-000000000101' AND action = 'daily_assignment.cleared' ORDER BY resource_id$$,
  $$VALUES ('c4d10000-0000-4000-8000-000000000502'::uuid, true), ('c4d10000-0000-4000-8000-000000000503'::uuid, true),
    ('c4d10000-0000-4000-8000-000000000507'::uuid, true), ('c4d10000-0000-4000-8000-000000000510'::uuid, true)$$,
  'the audit log records each removed orphan with no member named');

SELECT results_eq(
  $$SELECT id, to_jsonb(e) - ARRAY['workflow_status', 'archived_at', 'archived_by'] FROM public.rating_scheme_entries e
    WHERE organization_id = 'c4d10000-0000-4000-8000-000000000101' ORDER BY id$$,
  $$SELECT id, saved - ARRAY['workflow_status', 'status']
    FROM upgrade_fixture.invariant_rating_before ORDER BY id$$,
  'the upgrade keeps every Rating Scheme entry, including the two that already break a rule');
SELECT is(
  (SELECT count(*)::integer FROM pg_constraint
   WHERE conrelid = 'public.rating_scheme_entries'::regclass
     AND conname IN ('rating_scheme_entries_period_order_check', 'rating_scheme_entries_no_self_rating_check')),
  0, 'no Rating Scheme CHECK constraint exists to re-test the stored rows');
SELECT ok(
  EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.rating_scheme_entries'::regclass
    AND tgname = 'require_rating_scheme_entry_integrity' AND tgenabled = 'O'),
  'the Rating Scheme trigger is enabled, so the stored rows were not scanned');
SELECT lives_ok(
  $$DELETE FROM public.personnel WHERE id = 'c4d10000-0000-4000-8000-000000000303'$$,
  'deleting the reviewer of the stored entry whose period ends before it starts is not refused');
SELECT results_eq(
  $$SELECT reviewer_person_id, rating_period_start, rating_period_end FROM public.rating_scheme_entries
    WHERE id = 'c4d10000-0000-4000-8000-000000000603'$$,
  $$VALUES (NULL::uuid, '2024-12-31'::date, '2024-01-01'::date)$$,
  'the entry lost only its reviewer and kept its stored period');
SELECT lives_ok(
  $$UPDATE public.rating_scheme_entries SET notes = 'Edited' WHERE id IN
    ('c4d10000-0000-4000-8000-000000000602', 'c4d10000-0000-4000-8000-000000000603')$$,
  'an edit of another field of a stored entry that breaks a rule is not refused');
SELECT results_eq(
  $$SELECT notes FROM public.rating_scheme_entries WHERE id IN
    ('c4d10000-0000-4000-8000-000000000602', 'c4d10000-0000-4000-8000-000000000603') ORDER BY id$$,
  $$VALUES ('Edited'::text), ('Edited'::text)$$,
  'both stored entries hold the edited note');
SELECT throws_ok(
  $$INSERT INTO public.rating_scheme_entries (organization_id, rated_person_id, eval_type, senior_rater_person_id,
      rating_period_start, rating_period_end)
    VALUES ('c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000301', 'NCOER',
      'c4d10000-0000-4000-8000-000000000301', '2027-01-01', '2027-12-31')$$,
  '23514', NULL, 'a new entry that names the rated Person as senior rater is refused');
SELECT throws_ok(
  $$INSERT INTO public.rating_scheme_entries (organization_id, rated_person_id, eval_type, rating_period_start, rating_period_end)
    VALUES ('c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000301', 'NCOER', '2027-12-31', '2027-01-01')$$,
  '23514', NULL, 'a new entry whose period ends before it starts is refused');

SELECT results_eq(
  $$SELECT step_name, sort_order FROM public.onboarding_step_progress
    WHERE onboarding_id = 'c4d10000-0000-4000-8000-000000000801' ORDER BY sort_order, id$$,
  $$VALUES ('Paperwork', 0), ('Tied first', 4), ('Tied second', 5), ('After the tie', 6)$$,
  'the upgrade numbers the tied steps of a stored packet apart in template step id order and moves no other step ahead');
SELECT results_eq(
  $$SELECT step_name, sort_order FROM public.onboarding_step_progress
    WHERE onboarding_id = 'c4d10000-0000-4000-8000-000000000802' ORDER BY sort_order, id$$,
  $$VALUES ('Below the top', 0), ('At the top a', 1), ('At the top b', 2)$$,
  'a stored packet whose tied steps cannot be numbered apart below the largest integer is counted from zero in the same order');
SELECT throws_ok(
  $$UPDATE public.onboarding_step_progress SET completed = false WHERE id = 'c4d10000-0000-4000-8000-000000000901'$$,
  '55000', NULL, 'a step of a completed onboarding keeps its progress');
SELECT throws_ok(
  $$UPDATE public.groups SET organization_id = 'c4d10000-0000-4000-8000-000000000999'
    WHERE id = 'c4d10000-0000-4000-8000-000000000201'$$,
  '23514', 'A Group cannot move to another Organization', 'a Group cannot change Organization');
SELECT * FROM finish();
ROLLBACK;
