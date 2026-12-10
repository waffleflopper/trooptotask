BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations WHERE version = '20261113100000') THEN
    RAISE EXCEPTION 'Invariant data integrity fixture requires the preceding schema';
  END IF;
END;
$$;

CREATE SCHEMA IF NOT EXISTS upgrade_fixture;
INSERT INTO auth.users (id, email) VALUES
  ('c4d10000-0000-4000-8000-000000000001', 'invariant-data-integrity@example.test');
INSERT INTO public.organizations (id, name, created_by) VALUES
  ('c4d10000-0000-4000-8000-000000000101', 'Invariant Data Integrity', 'c4d10000-0000-4000-8000-000000000001');
INSERT INTO public.groups (id, organization_id, name) VALUES
  ('c4d10000-0000-4000-8000-000000000201', 'c4d10000-0000-4000-8000-000000000101', 'Kept Group'),
  ('c4d10000-0000-4000-8000-000000000202', 'c4d10000-0000-4000-8000-000000000101', 'Deleted Group'),
  ('c4d10000-0000-4000-8000-000000000302', 'c4d10000-0000-4000-8000-000000000101', 'Shares the deleted Person id');
INSERT INTO public.personnel (id, organization_id, rank, first_name, last_name, slug) VALUES
  ('c4d10000-0000-4000-8000-000000000301', 'c4d10000-0000-4000-8000-000000000101', 'SGT', 'Kept', 'Able', 'integrity-able'),
  ('c4d10000-0000-4000-8000-000000000302', 'c4d10000-0000-4000-8000-000000000101', 'SGT', 'Deleted', 'Baker', 'integrity-baker'),
  ('c4d10000-0000-4000-8000-000000000303', 'c4d10000-0000-4000-8000-000000000101', 'SGT', 'Reviewer', 'Charlie', 'integrity-charlie');
INSERT INTO public.assignment_types (id, organization_id, name, short_name, assign_to) VALUES
  ('c4d10000-0000-4000-8000-000000000401', 'c4d10000-0000-4000-8000-000000000101', 'Duty', 'D', 'personnel'),
  ('c4d10000-0000-4000-8000-000000000402', 'c4d10000-0000-4000-8000-000000000101', 'Group Duty', 'GD', 'group');
INSERT INTO public.daily_assignments (id, organization_id, assignment_type_id, date, assignee_id) VALUES
  ('c4d10000-0000-4000-8000-000000000501', 'c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000401', (((now() AT TIME ZONE 'UTC') + interval '14 hours')::date + 30), 'c4d10000-0000-4000-8000-000000000301'),
  ('c4d10000-0000-4000-8000-000000000502', 'c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000401', (((now() AT TIME ZONE 'UTC') + interval '14 hours')::date + 31), 'c4d10000-0000-4000-8000-000000000302'),
  ('c4d10000-0000-4000-8000-000000000503', 'c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000402', (((now() AT TIME ZONE 'UTC') + interval '14 hours')::date + 32), 'c4d10000-0000-4000-8000-000000000202'),
  ('c4d10000-0000-4000-8000-000000000504', 'c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000402', (((now() AT TIME ZONE 'UTC') + interval '14 hours')::date + 33), 'c4d10000-0000-4000-8000-000000000201'),
  ('c4d10000-0000-4000-8000-000000000505', 'c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000401', '2020-06-05', 'c4d10000-0000-4000-8000-000000000302'),
  ('c4d10000-0000-4000-8000-000000000506', 'c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000401',
    (((now() AT TIME ZONE 'UTC') + interval '14 hours')::date - 2), 'c4d10000-0000-4000-8000-000000000302'),
  ('c4d10000-0000-4000-8000-000000000507', 'c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000401',
    (((now() AT TIME ZONE 'UTC') + interval '14 hours')::date + 2), 'c4d10000-0000-4000-8000-000000000302'),
  ('c4d10000-0000-4000-8000-000000000508', 'c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000401',
    (((now() AT TIME ZONE 'UTC') + interval '14 hours')::date), 'c4d10000-0000-4000-8000-000000000302'),
  ('c4d10000-0000-4000-8000-000000000509', 'c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000402',
    (((now() AT TIME ZONE 'UTC') + interval '14 hours')::date + 34), 'c4d10000-0000-4000-8000-000000000302'),
  ('c4d10000-0000-4000-8000-000000000510', 'c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000402',
    (((now() AT TIME ZONE 'UTC') + interval '14 hours')::date + 35), 'c4d10000-0000-4000-8000-000000000301');
INSERT INTO public.roster_swaps (id, organization_id, assignment_type_id, first_date, first_held_by, first_source,
  second_date, second_held_by, second_source) VALUES
  ('c4d10000-0000-4000-8000-000000000b01', 'c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000401',
    ((now() AT TIME ZONE 'UTC')::date + 40), 'c4d10000-0000-4000-8000-000000000301', 'manual',
    ((now() AT TIME ZONE 'UTC')::date + 41), 'c4d10000-0000-4000-8000-000000000302', 'manual'),
  ('c4d10000-0000-4000-8000-000000000b02', 'c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000401',
    ((now() AT TIME ZONE 'UTC')::date - 1), 'c4d10000-0000-4000-8000-000000000302', 'manual',
    ((now() AT TIME ZONE 'UTC')::date + 50), 'c4d10000-0000-4000-8000-000000000301', 'manual'),
  ('c4d10000-0000-4000-8000-000000000b03', 'c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000401',
    ((now() AT TIME ZONE 'UTC')::date - 2), 'c4d10000-0000-4000-8000-000000000302', 'manual',
    ((now() AT TIME ZONE 'UTC')::date + 51), 'c4d10000-0000-4000-8000-000000000301', 'manual'),
  ('c4d10000-0000-4000-8000-000000000b04', 'c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000401',
    ((now() AT TIME ZONE 'UTC')::date + 42), 'c4d10000-0000-4000-8000-000000000301', 'manual',
    ((now() AT TIME ZONE 'UTC')::date + 43), 'c4d10000-0000-4000-8000-000000000303', 'manual');
DELETE FROM public.personnel WHERE id = 'c4d10000-0000-4000-8000-000000000302';
DELETE FROM public.groups WHERE id = 'c4d10000-0000-4000-8000-000000000202';

INSERT INTO public.rating_scheme_entries (id, organization_id, rated_person_id, eval_type, rater_person_id,
  rating_period_start, rating_period_end, notes) VALUES
  ('c4d10000-0000-4000-8000-000000000601', 'c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000301', 'NCOER', NULL, '2026-01-01', '2026-12-31', 'Valid'),
  ('c4d10000-0000-4000-8000-000000000602', 'c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000301', 'NCOER', 'c4d10000-0000-4000-8000-000000000301', '2025-01-01', '2025-12-31', 'Rated their own rater'),
  ('c4d10000-0000-4000-8000-000000000603', 'c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000301', 'NCOER', NULL, '2024-12-31', '2024-01-01', 'Ends before it starts');
UPDATE public.rating_scheme_entries SET reviewer_person_id = 'c4d10000-0000-4000-8000-000000000303'
WHERE id = 'c4d10000-0000-4000-8000-000000000603';

INSERT INTO public.onboarding_templates (id, organization_id, name) VALUES
  ('c4d10000-0000-4000-8000-000000000701', 'c4d10000-0000-4000-8000-000000000101', 'Closed Template');
INSERT INTO public.onboarding_template_steps (id, organization_id, template_id, name, step_type, sort_order) VALUES
  ('c4d10000-0000-4000-8000-000000000a01', 'c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000701', 'Tied first', 'checkbox', 4),
  ('c4d10000-0000-4000-8000-000000000a02', 'c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000701', 'Tied second', 'checkbox', 4);
INSERT INTO public.personnel_onboardings (id, organization_id, personnel_id, template_id, started_at, status, completed_at) VALUES
  ('c4d10000-0000-4000-8000-000000000801', 'c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000301', 'c4d10000-0000-4000-8000-000000000701', '2029-01-01', 'completed', '2029-01-05');
INSERT INTO public.onboarding_step_progress (id, organization_id, onboarding_id, step_name, step_type, sort_order, completed, active) VALUES
  ('c4d10000-0000-4000-8000-000000000901', 'c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000801', 'Paperwork', 'checkbox', 0, true, true);
INSERT INTO public.onboarding_step_progress (id, organization_id, onboarding_id, template_step_id, step_name, step_type, sort_order) VALUES
  ('c4d10000-0000-4000-8000-000000000912', 'c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000801', 'c4d10000-0000-4000-8000-000000000a01', 'Tied first', 'checkbox', 4),
  ('c4d10000-0000-4000-8000-000000000911', 'c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000801', 'c4d10000-0000-4000-8000-000000000a02', 'Tied second', 'checkbox', 4),
  ('c4d10000-0000-4000-8000-000000000913', 'c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000801', NULL, 'After the tie', 'checkbox', 5);
INSERT INTO public.personnel_onboardings (id, organization_id, personnel_id, template_id, started_at, status, completed_at) VALUES
  ('c4d10000-0000-4000-8000-000000000802', 'c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000301', 'c4d10000-0000-4000-8000-000000000701', '2029-01-01', 'completed', '2029-01-05');
INSERT INTO public.onboarding_step_progress (id, organization_id, onboarding_id, step_name, step_type, sort_order) VALUES
  ('c4d10000-0000-4000-8000-000000000920', 'c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000802', 'Below the top', 'checkbox', 7),
  ('c4d10000-0000-4000-8000-000000000922', 'c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000802', 'At the top b', 'checkbox', 2147483647),
  ('c4d10000-0000-4000-8000-000000000921', 'c4d10000-0000-4000-8000-000000000101', 'c4d10000-0000-4000-8000-000000000802', 'At the top a', 'checkbox', 2147483647);

CREATE TABLE upgrade_fixture.invariant_dates AS
  SELECT (now() AT TIME ZONE 'UTC')::date AS utc_date,
    (((now() AT TIME ZONE 'UTC') + interval '14 hours')::date) AS cutoff;
CREATE TABLE upgrade_fixture.invariant_rating_before AS
  SELECT id, to_jsonb(e) AS saved FROM public.rating_scheme_entries e
  WHERE organization_id = 'c4d10000-0000-4000-8000-000000000101';
CREATE TABLE upgrade_fixture.invariant_assignments_before AS
  SELECT id, to_jsonb(a) AS saved FROM public.daily_assignments a
  WHERE organization_id = 'c4d10000-0000-4000-8000-000000000101';
DO $$
BEGIN
  IF (SELECT count(*) FROM upgrade_fixture.invariant_rating_before) <> 3
    OR (SELECT count(*) FROM upgrade_fixture.invariant_assignments_before) <> 10 THEN
    RAISE EXCEPTION 'Invariant data integrity upgrade fixture is incomplete';
  END IF;
END;
$$;
COMMIT;
