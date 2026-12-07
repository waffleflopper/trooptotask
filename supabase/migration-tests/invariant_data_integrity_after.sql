BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();

SELECT results_eq(
  $$SELECT id FROM public.daily_assignments
    WHERE organization_id = 'c4d10000-0000-4000-8000-000000000101' ORDER BY id$$,
  $$VALUES ('c4d10000-0000-4000-8000-000000000501'::uuid), ('c4d10000-0000-4000-8000-000000000504'::uuid),
    ('c4d10000-0000-4000-8000-000000000505'::uuid)$$,
  'the upgrade removes the upcoming daily assignments of a deleted Person and a deleted Group and keeps the others, including past days');
SELECT results_eq(
  $$SELECT id, to_jsonb(a) FROM public.daily_assignments a
    WHERE organization_id = 'c4d10000-0000-4000-8000-000000000101' ORDER BY id$$,
  $$SELECT id, saved FROM upgrade_fixture.invariant_assignments_before
    WHERE id IN ('c4d10000-0000-4000-8000-000000000501', 'c4d10000-0000-4000-8000-000000000504',
      'c4d10000-0000-4000-8000-000000000505') ORDER BY id$$,
  'the kept daily assignments are unchanged');
SELECT results_eq(
  $$SELECT resource_id, user_id IS NULL FROM public.audit_logs
    WHERE org_id = 'c4d10000-0000-4000-8000-000000000101' AND action = 'daily_assignment.cleared' ORDER BY resource_id$$,
  $$VALUES ('c4d10000-0000-4000-8000-000000000502'::uuid, true), ('c4d10000-0000-4000-8000-000000000503'::uuid, true)$$,
  'the audit log records each removed orphan with no member named');

SELECT results_eq(
  $$SELECT id, to_jsonb(e) - ARRAY['workflow_status', 'archived_at', 'archived_by'] FROM public.rating_scheme_entries e
    WHERE organization_id = 'c4d10000-0000-4000-8000-000000000101' ORDER BY id$$,
  $$SELECT id, saved - ARRAY['workflow_status', 'status']
    FROM upgrade_fixture.invariant_rating_before ORDER BY id$$,
  'the upgrade keeps every Rating Scheme entry, including the two that already break a rule');
SELECT is(
  (SELECT count(*)::integer FROM pg_constraint
   WHERE conrelid = 'public.rating_scheme_entries'::regclass AND contype = 'c' AND NOT convalidated
     AND conname IN ('rating_scheme_entries_period_order_check', 'rating_scheme_entries_no_self_rating_check')),
  2, 'both Rating Scheme constraints exist and are NOT VALID, so the stored rows were not scanned');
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

SELECT throws_ok(
  $$UPDATE public.onboarding_step_progress SET completed = false WHERE id = 'c4d10000-0000-4000-8000-000000000901'$$,
  '55000', NULL, 'a step of a completed onboarding keeps its progress');
SELECT throws_ok(
  $$UPDATE public.groups SET organization_id = 'c4d10000-0000-4000-8000-000000000999'
    WHERE id = 'c4d10000-0000-4000-8000-000000000201'$$,
  '23514', 'A Group cannot move to another Organization', 'a Group cannot change Organization');
SELECT * FROM finish();
ROLLBACK;
