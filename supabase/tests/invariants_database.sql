BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();
SET LOCAL TIME ZONE 'UTC';

CREATE FUNCTION pg_temp.u(n bigint) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('d81e0000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
CREATE FUNCTION pg_temp.ahead(days integer) RETURNS date LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT calendar_private.latest_local_date(now()) + days
$$;
CREATE FUNCTION pg_temp.act(n integer) RETURNS void LANGUAGE sql AS $$
  SELECT set_config('request.jwt.claim.sub', pg_temp.u(n)::text, true),
    set_config('request.jwt.claims', json_build_object('sub', pg_temp.u(n), 'role', 'authenticated')::text, true);
$$;

INSERT INTO auth.users (id, email) VALUES
  (pg_temp.u(1), 'invariants-owner@example.test'),
  (pg_temp.u(2), 'invariants-scoped@example.test'),
  (pg_temp.u(3), 'invariants-gamma@example.test');
INSERT INTO public.organizations (id, name, created_by) VALUES
  (pg_temp.u(101), 'Invariant A', pg_temp.u(1)),
  (pg_temp.u(102), 'Invariant B', pg_temp.u(1));
INSERT INTO public.groups (id, organization_id, name) VALUES
  (pg_temp.u(201), pg_temp.u(101), 'Alpha'),
  (pg_temp.u(202), pg_temp.u(101), 'Bravo'),
  (pg_temp.u(203), pg_temp.u(101), 'Gamma'),
  (pg_temp.u(204), pg_temp.u(101), 'Delta'),
  (pg_temp.u(211), pg_temp.u(102), 'B Alpha');
INSERT INTO public.organization_memberships (
  organization_id, user_id, role, member_preset, capability_overrides, access_scope_kind, access_scope_group_ids
) VALUES
  (pg_temp.u(101), pg_temp.u(1), 'owner', 'editor', '{}', 'organization', ARRAY[]::uuid[]),
  (pg_temp.u(102), pg_temp.u(1), 'owner', 'editor', '{}', 'organization', ARRAY[]::uuid[]),
  (pg_temp.u(101), pg_temp.u(2), 'member', 'editor', '{}', 'groups', ARRAY[pg_temp.u(201)]),
  (pg_temp.u(101), pg_temp.u(3), 'member', 'viewer', '{}', 'groups', ARRAY[pg_temp.u(203)]);
INSERT INTO public.personnel (id, organization_id, group_id, rank, first_name, last_name, slug) VALUES
  (pg_temp.u(301), pg_temp.u(101), pg_temp.u(201), 'SPC', 'Alpha', 'One', 'invariant-alpha-one'),
  (pg_temp.u(302), pg_temp.u(101), pg_temp.u(202), 'SPC', 'Bravo', 'Two', 'invariant-bravo-two'),
  (pg_temp.u(303), pg_temp.u(101), pg_temp.u(201), 'SPC', 'Alpha', 'Three', 'invariant-alpha-three'),
  (pg_temp.u(311), pg_temp.u(102), pg_temp.u(211), 'SPC', 'Other', 'Org', 'invariant-other-org'),
  (pg_temp.u(304), pg_temp.u(101), NULL, 'SPC', 'No', 'Group', 'invariant-no-group');
INSERT INTO public.status_types (id, organization_id, name) VALUES (pg_temp.u(501), pg_temp.u(101), 'Leave');
INSERT INTO public.training_types (id, organization_id, name) VALUES (pg_temp.u(601), pg_temp.u(101), 'CPR');
INSERT INTO public.assignment_types (id, organization_id, name, short_name, assign_to) VALUES
  (pg_temp.u(401), pg_temp.u(101), 'Duty', 'D', 'personnel'),
  (pg_temp.u(402), pg_temp.u(101), 'Group Duty', 'GD', 'group'),
  (pg_temp.u(412), pg_temp.u(102), 'B Duty', 'BD', 'personnel');

SELECT is_empty(
  $$ SELECT c.oid::regclass::text FROM pg_class c
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND NOT c.relrowsecurity $$,
  'DB-P1: every public table has row level security enabled');

SELECT is_empty(
  $$ SELECT a.attrelid::regclass::text || '.' || a.attname || '/' || b.attname
     FROM pg_attribute a
     JOIN pg_attribute b ON b.attrelid = a.attrelid AND NOT b.attisdropped
     JOIN pg_class c ON c.oid = a.attrelid AND c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
     WHERE NOT a.attisdropped
       AND ((a.attname LIKE '%start%' AND b.attname = replace(a.attname, 'start', 'end'))
         OR (a.attname LIKE '%from%' AND b.attname = replace(a.attname, 'from', 'to')))
       AND NOT EXISTS (
         SELECT 1 FROM pg_constraint k
         WHERE k.conrelid = a.attrelid AND k.contype = 'c'
           AND pg_get_constraintdef(k.oid) ~ ('\m' || a.attname || '\M')
           AND pg_get_constraintdef(k.oid) ~ ('\m' || b.attname || '\M'))
       AND NOT (c.relname = 'rating_scheme_entries' AND a.attname = 'rating_period_start' AND EXISTS (
         SELECT 1 FROM pg_trigger t
         WHERE t.tgrelid = a.attrelid AND t.tgname = 'require_rating_scheme_entry_integrity'
           AND t.tgenabled IN ('O', 'A'))) $$,
  'DB-P2: every start/end date pair has a CHECK naming both columns, except the rating period, whose trigger DB-C1 runs');
SELECT pg_temp.act(1);
SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$ INSERT INTO public.availability_entries (organization_id, personnel_id, status_type_id, start_date, end_date)
     VALUES (pg_temp.u(101), pg_temp.u(301), pg_temp.u(501), '2029-02-10', '2029-02-01') $$,
  '23514', NULL, 'DB-P2: an availability entry that ends before it starts is refused');
RESET ROLE;

SELECT pg_temp.act(1);
SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$ INSERT INTO public.rating_scheme_entries
       (id, organization_id, rated_person_id, eval_type, rating_period_start, rating_period_end)
     VALUES (pg_temp.u(901), pg_temp.u(101), pg_temp.u(301), 'OER', '2027-12-31', '2027-01-01') $$,
  '23514', NULL, 'DB-C1: a signed-in owner cannot save a rating period that ends a year before it starts');
SELECT lives_ok(
  $$ INSERT INTO public.rating_scheme_entries
       (id, organization_id, rated_person_id, eval_type, rating_period_start, rating_period_end)
     VALUES (pg_temp.u(902), pg_temp.u(101), pg_temp.u(301), 'OER', '2027-06-01', '2027-06-01') $$,
  'DB-C1: a period that starts and ends on the same day is saved');
SELECT throws_ok(
  $$ UPDATE public.rating_scheme_entries SET rating_period_end = '2027-05-31' WHERE id = pg_temp.u(902) $$,
  '23514', NULL, 'DB-C1: editing a saved period so it ends before it starts is refused');
SELECT throws_ok(
  $$ INSERT INTO public.rating_scheme_entries
       (organization_id, rated_person_id, eval_type, rater_person_id, rating_period_start, rating_period_end)
     VALUES (pg_temp.u(101), pg_temp.u(301), 'OER', pg_temp.u(301), '2027-01-01', '2027-12-31') $$,
  '23514', NULL, 'R-C1: an entry cannot name the rated Person as rater');
SELECT throws_ok(
  $$ INSERT INTO public.rating_scheme_entries
       (organization_id, rated_person_id, eval_type, intermediate_rater_person_id, rating_period_start, rating_period_end)
     VALUES (pg_temp.u(101), pg_temp.u(301), 'OER', pg_temp.u(301), '2027-01-01', '2027-12-31') $$,
  '23514', NULL, 'R-C1: an entry cannot name the rated Person as intermediate rater');
SELECT throws_ok(
  $$ INSERT INTO public.rating_scheme_entries
       (organization_id, rated_person_id, eval_type, senior_rater_person_id, rating_period_start, rating_period_end)
     VALUES (pg_temp.u(101), pg_temp.u(301), 'OER', pg_temp.u(301), '2027-01-01', '2027-12-31') $$,
  '23514', NULL, 'R-C1: an entry cannot name the rated Person as senior rater');
SELECT throws_ok(
  $$ UPDATE public.rating_scheme_entries SET rater_person_id = pg_temp.u(301) WHERE id = pg_temp.u(902) $$,
  '23514', NULL, 'R-C1: editing a saved entry so the rated Person rates themselves is refused');
SELECT lives_ok(
  $$ UPDATE public.rating_scheme_entries
     SET rater_person_id = pg_temp.u(302), intermediate_rater_person_id = pg_temp.u(303), senior_rater_person_id = pg_temp.u(302)
     WHERE id = pg_temp.u(902) $$,
  'R-C1: other Personnel can fill every rater slot, including the same Person in two slots');
RESET ROLE;
SELECT is_empty(
  $$ SELECT id FROM public.rating_scheme_entries WHERE id = pg_temp.u(901) $$,
  'DB-C1: the refused reversed period was not stored');
SELECT is(
  (SELECT count(*)::integer FROM pg_constraint
   WHERE conrelid = 'public.rating_scheme_entries'::regclass
     AND conname IN ('rating_scheme_entries_period_order_check', 'rating_scheme_entries_no_self_rating_check')),
  0, 'DB-C1: no CHECK constraint re-tests a stored Rating Scheme entry on every unrelated update');

INSERT INTO public.personnel (id, organization_id, group_id, rank, first_name, last_name, slug) VALUES
  (pg_temp.u(309), pg_temp.u(101), pg_temp.u(202), 'SPC', 'Legacy', 'Reviewer', 'invariant-legacy-reviewer'),
  (pg_temp.u(310), pg_temp.u(101), pg_temp.u(202), 'SPC', 'Legacy', 'Rater', 'invariant-legacy-rater');
SET CONSTRAINTS ALL IMMEDIATE;
ALTER TABLE public.rating_scheme_entries DISABLE TRIGGER require_rating_scheme_entry_integrity;
INSERT INTO public.rating_scheme_entries
  (id, organization_id, rated_person_id, eval_type, rater_person_id, reviewer_person_id, rating_period_start, rating_period_end, notes)
VALUES
  (pg_temp.u(911), pg_temp.u(101), pg_temp.u(301), 'OER', pg_temp.u(310), pg_temp.u(309), '2027-12-31', '2027-01-01', 'Legacy reversed'),
  (pg_temp.u(912), pg_temp.u(101), pg_temp.u(301), 'OER', pg_temp.u(301), NULL, '2027-01-01', '2027-12-31', 'Legacy self rated');
SET CONSTRAINTS ALL IMMEDIATE;
ALTER TABLE public.rating_scheme_entries ENABLE TRIGGER require_rating_scheme_entry_integrity;
SELECT lives_ok(
  $$ DELETE FROM public.personnel WHERE id = pg_temp.u(309) $$,
  'DB-C1: deleting the reviewer of a stored entry whose period is reversed is not refused');
SELECT results_eq(
  $$ SELECT reviewer_person_id, rating_period_start, rating_period_end FROM public.rating_scheme_entries WHERE id = pg_temp.u(911) $$,
  $$ VALUES (NULL::uuid, '2027-12-31'::date, '2027-01-01'::date) $$,
  'DB-C1: the entry loses only its reviewer and keeps its stored period');
SELECT lives_ok(
  $$ DELETE FROM public.personnel WHERE id = pg_temp.u(310) $$,
  'DB-C1: deleting the rater of a stored entry whose period is reversed is not refused');
SELECT results_eq(
  $$ SELECT rater_person_id, rating_period_start, rating_period_end FROM public.rating_scheme_entries WHERE id = pg_temp.u(911) $$,
  $$ VALUES (NULL::uuid, '2027-12-31'::date, '2027-01-01'::date) $$,
  'DB-C1: the entry loses only its rater and keeps its stored period');
SELECT lives_ok(
  $$ UPDATE public.rating_scheme_entries SET notes = 'Edited note' WHERE id IN (pg_temp.u(911), pg_temp.u(912)) $$,
  'DB-C1: an edit of another field of a stored entry that breaks a rule is not refused');
SELECT results_eq(
  $$ SELECT notes FROM public.rating_scheme_entries WHERE id IN (pg_temp.u(911), pg_temp.u(912)) ORDER BY id $$,
  $$ VALUES ('Edited note'::text), ('Edited note'::text) $$,
  'DB-C1: both stored entries hold the edited note');
SELECT lives_ok(
  $$ UPDATE public.rating_scheme_entries SET rater_person_id = NULL WHERE id = pg_temp.u(912) $$,
  'R-C1: clearing a rater is never refused');
SELECT results_eq(
  $$ SELECT rater_person_id FROM public.rating_scheme_entries WHERE id = pg_temp.u(912) $$,
  $$ VALUES (NULL::uuid) $$,
  'R-C1: the cleared rater is gone');
SELECT throws_ok(
  $$ UPDATE public.rating_scheme_entries SET rating_period_start = '2028-01-01' WHERE id = pg_temp.u(911) $$,
  '23514', 'The rating period cannot end before it starts',
  'DB-C1: changing a date of a stored reversed entry to another reversed period is refused');
SELECT throws_ok(
  $$ UPDATE public.rating_scheme_entries SET intermediate_rater_person_id = rated_person_id WHERE id = pg_temp.u(912) $$,
  '23514', 'The rated Soldier cannot be their own rater, intermediate rater or senior rater',
  'R-C1: naming the rated Person as a rater on a stored entry is refused');
SELECT lives_ok(
  $$ UPDATE public.rating_scheme_entries SET rating_period_end = '2028-12-31' WHERE id = pg_temp.u(911) $$,
  'DB-C1: correcting the period of a stored reversed entry is accepted');
SELECT results_eq(
  $$ SELECT rating_period_start, rating_period_end FROM public.rating_scheme_entries WHERE id = pg_temp.u(911) $$,
  $$ VALUES ('2027-12-31'::date, '2028-12-31'::date) $$,
  'DB-C1: the corrected period is stored');
SELECT throws_ok(
  $$ INSERT INTO public.rating_scheme_entries (organization_id, rated_person_id, eval_type, rating_period_start, rating_period_end)
     VALUES (pg_temp.u(101), pg_temp.u(301), 'OER', '2027-12-31', '2027-01-01') $$,
  '23514', 'The rating period cannot end before it starts',
  'DB-C1: a new entry with a reversed period is still refused after the legacy rows were stored');

SELECT pg_temp.act(1);
SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$ INSERT INTO public.availability_entries (organization_id, personnel_id, status_type_id, start_date, end_date)
     VALUES (pg_temp.u(101), pg_temp.u(311), pg_temp.u(501), '2029-02-01', '2029-02-02') $$,
  '42501', NULL, 'DB-P3: availability in A for a Person of B is refused');
SELECT throws_ok(
  $$ INSERT INTO public.leader_notes (organization_id, personnel_id, author, text)
     VALUES (pg_temp.u(101), pg_temp.u(311), 'Owner', 'Cross organization') $$,
  '42501', NULL, 'DB-P3: a leader note in A for a Person of B is refused');
SELECT throws_ok(
  $$ INSERT INTO public.rating_scheme_entries (organization_id, rated_person_id, eval_type, rating_period_start, rating_period_end)
     VALUES (pg_temp.u(101), pg_temp.u(311), 'OER', '2027-01-01', '2027-12-31') $$,
  '42501', NULL, 'DB-P3: a Rating Scheme entry in A for a Person of B is refused');
SELECT throws_ok(
  $$ INSERT INTO public.personnel_trainings (organization_id, personnel_id, training_type_id)
     VALUES (pg_temp.u(101), pg_temp.u(311), pg_temp.u(601)) $$,
  '42501', NULL, 'DB-P3: a training record in A for a Person of B is refused');
SELECT throws_ok(
  $$ INSERT INTO public.daily_assignments (organization_id, assignment_type_id, date, assignee_id)
     VALUES (pg_temp.u(101), pg_temp.u(412), '2029-02-01', pg_temp.u(301)::text) $$,
  '42501', NULL, 'DB-P3: a daily assignment in A on an assignment type of B is refused');
INSERT INTO public.availability_entries (id, organization_id, personnel_id, status_type_id, start_date, end_date)
VALUES (pg_temp.u(701), pg_temp.u(101), pg_temp.u(301), pg_temp.u(501), '2029-02-01', '2029-02-02');
SELECT throws_ok(
  $$ UPDATE public.availability_entries SET personnel_id = pg_temp.u(311) WHERE id = pg_temp.u(701) $$,
  '42501', NULL, 'DB-P3: repointing an availability entry in A at a Person of B is refused');
RESET ROLE;

SELECT pg_temp.act(1);
SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$ UPDATE public.personnel SET organization_id = pg_temp.u(102), group_id = pg_temp.u(211) WHERE id = pg_temp.u(301) $$,
  '23503', NULL, 'DB-P4: an owner of both Organizations cannot move a Person from A to B');
SELECT throws_ok(
  $$ UPDATE public.personnel SET organization_id = pg_temp.u(102) WHERE id = pg_temp.u(304) $$,
  '23503', NULL, 'DB-P4: an owner of both Organizations cannot move a Person with no Group from A to B');
RESET ROLE;
SELECT ok(
  NOT has_table_privilege('authenticated', 'public.personnel_attribute_history', 'INSERT')
    AND NOT has_table_privilege('authenticated', 'public.personnel_attribute_history', 'UPDATE')
    AND NOT has_table_privilege('authenticated', 'public.personnel_attribute_history', 'DELETE')
    AND NOT has_table_privilege('authenticated', 'public.personnel_attribute_history', 'TRUNCATE')
    AND NOT has_table_privilege('anon', 'public.personnel_attribute_history', 'DELETE'),
  'DB-P4: signed-in and anonymous callers cannot remove the attribute history row that pins the Organization');
SELECT results_eq(
  $$ SELECT c.confupdtype::text, c.conkey = ARRAY[
              (SELECT attnum FROM pg_attribute WHERE attrelid = c.conrelid AND attname = 'organization_id'),
              (SELECT attnum FROM pg_attribute WHERE attrelid = c.conrelid AND attname = 'personnel_id')]::smallint[]
     FROM pg_constraint c WHERE c.conname = 'personnel_attribute_history_personnel_fkey' $$,
  $$ VALUES ('a'::text, true) $$,
  'DB-P4: the history foreign key carries organization_id and refuses a parent key update');
SELECT results_eq(
  $$ SELECT t.tgenabled::text, (t.tgtype & 1) = 1, (t.tgtype & 4) = 4, t.tgqual IS NULL
     FROM pg_trigger t WHERE t.tgrelid = 'public.personnel'::regclass AND t.tgname = 'record_personnel_attributes_on_insert' $$,
  $$ VALUES ('O'::text, true, true, true) $$,
  'DB-P4: every inserted Person gets an attribute history row from an always-enabled, unconditional row trigger');
SELECT is(
  (SELECT count(*)::integer FROM public.personnel p
   WHERE p.id IN (pg_temp.u(301), pg_temp.u(302), pg_temp.u(303), pg_temp.u(304), pg_temp.u(311))
     AND NOT EXISTS (SELECT 1 FROM public.personnel_attribute_history h
                     WHERE h.organization_id = p.organization_id AND h.personnel_id = p.id)),
  0, 'DB-P4: each fixture Person already has its history row');

INSERT INTO public.daily_assignments (organization_id, assignment_type_id, date, assignee_id) VALUES
  (pg_temp.u(101), pg_temp.u(401), pg_temp.ahead(60), pg_temp.u(302)::text),
  (pg_temp.u(101), pg_temp.u(401), pg_temp.ahead(61), pg_temp.u(301)::text);
SELECT pg_temp.act(2);
SET LOCAL ROLE authenticated;
SELECT set_eq(
  $$ SELECT id FROM public.personnel WHERE organization_id IN (pg_temp.u(101), pg_temp.u(102)) $$,
  $$ VALUES (pg_temp.u(301)), (pg_temp.u(303)) $$,
  'DB-P5: the Alpha-scoped editor sees only Alpha Personnel');
SELECT set_eq(
  $$ SELECT assignee_id FROM public.daily_assignments WHERE organization_id = pg_temp.u(101) AND date BETWEEN pg_temp.ahead(60) AND pg_temp.ahead(61) $$,
  $$ VALUES (pg_temp.u(301)::text) $$,
  'DB-P5: the Alpha-scoped editor sees only the Alpha Person''s daily assignment');
SELECT throws_ok(
  $$ INSERT INTO public.availability_entries (organization_id, personnel_id, status_type_id, start_date, end_date)
     VALUES (pg_temp.u(101), pg_temp.u(302), pg_temp.u(501), '2029-02-01', '2029-02-02') $$,
  '42501', NULL, 'DB-P5: the Alpha-scoped editor cannot add availability for a Bravo Person');
SELECT throws_ok(
  $$ UPDATE public.personnel SET group_id = pg_temp.u(202) WHERE id = pg_temp.u(301) $$,
  '42501', NULL, 'DB-P5: the Alpha-scoped editor cannot move an Alpha Person into Bravo');
SELECT throws_ok(
  $$ UPDATE public.personnel SET group_id = NULL WHERE id = pg_temp.u(301) $$,
  '42501', NULL, 'DB-P5: the Alpha-scoped editor cannot move an Alpha Person out of every Group');
SELECT set_eq(
  $$ SELECT id FROM public.groups WHERE organization_id = pg_temp.u(101) $$,
  $$ VALUES (pg_temp.u(201)) $$,
  'DB-P5: the Alpha-scoped editor sees only the Alpha Group');
RESET ROLE;

INSERT INTO public.daily_assignments (organization_id, assignment_type_id, date, assignee_id) VALUES
  (pg_temp.u(101), pg_temp.u(401), pg_temp.ahead(30), pg_temp.u(303)::text),
  (pg_temp.u(101), pg_temp.u(402), pg_temp.ahead(30), pg_temp.u(204)::text),
  (pg_temp.u(101), pg_temp.u(401), '2020-03-01', pg_temp.u(303)::text),
  (pg_temp.u(101), pg_temp.u(402), '2020-03-01', pg_temp.u(204)::text);
SELECT pg_temp.act(1);
SET LOCAL ROLE authenticated;
SELECT is(public.archive_personnel(pg_temp.u(101), ARRAY[pg_temp.u(303)], '2030-01-01T00:00:00Z'), 1,
  'DB-C2: the owner archives the Person');
DELETE FROM public.personnel WHERE id = pg_temp.u(303);
DELETE FROM public.groups WHERE id = pg_temp.u(204);
RESET ROLE;
SELECT is(
  (SELECT count(*)::integer FROM public.personnel WHERE id = pg_temp.u(303))
    + (SELECT count(*)::integer FROM public.groups WHERE id = pg_temp.u(204)),
  0, 'DB-C2: the owner deletes the archived Person and the Group through the table policies');
SELECT is(
  (SELECT count(*)::integer FROM public.daily_assignments WHERE organization_id = pg_temp.u(101) AND date = pg_temp.ahead(30)),
  0, 'DB-C2: deleting a Person and a Group removes the future daily assignments that named them');
SELECT is(
  (SELECT count(*)::integer FROM public.daily_assignments WHERE organization_id = pg_temp.u(101) AND date = '2020-03-01'),
  2, 'DB-C2: daily assignments of earlier days stay as served duty');
SELECT results_eq(
  $$ SELECT assignee_id FROM public.daily_assignments
     WHERE organization_id = pg_temp.u(101) AND date IN (pg_temp.ahead(60), pg_temp.ahead(61)) ORDER BY date $$,
  $$ VALUES (pg_temp.u(302)::text), (pg_temp.u(301)::text) $$,
  'DB-C2: daily assignments of Personnel who were not deleted are kept');
SELECT is(calendar_private.latest_local_date('2030-12-01 09:59:59+00'), '2030-12-01'::date,
  'DB-C2: at 09:59:59 UTC the farthest-ahead zone is still on the same date');
SELECT is(calendar_private.latest_local_date('2030-12-01 10:00:00+00'), '2030-12-02'::date,
  'DB-C2: at 10:00 UTC the farthest-ahead zone is on the next date');
SELECT is(calendar_private.latest_local_date('2030-12-01 14:30:00+00'), '2030-12-02'::date,
  'DB-C2: at 00:30 on December 2 in Guam the cutoff is December 2');
SET LOCAL TIME ZONE 'Pacific/Pago_Pago';
SELECT is(calendar_private.latest_local_date('2030-12-01 10:00:00+00'), '2030-12-02'::date,
  'DB-C2: the cutoff does not depend on the session time zone');
SET LOCAL TIME ZONE 'UTC';
SELECT is_empty(
  $$ SELECT instant, zone.name FROM generate_series('2030-12-01'::timestamptz, '2030-12-03', interval '30 minutes') AS instant,
       pg_timezone_names AS zone
     WHERE (instant AT TIME ZONE zone.name)::date > calendar_private.latest_local_date(instant) $$,
  'DB-C2: no time zone is ever on a later date than the cutoff');
SELECT is_empty(
  $$ SELECT instant FROM generate_series('2030-12-01'::timestamptz, '2030-12-03', interval '30 minutes') AS instant
     WHERE NOT EXISTS (
       SELECT 1 FROM pg_timezone_names AS zone
       WHERE (instant AT TIME ZONE zone.name)::date = calendar_private.latest_local_date(instant)) $$,
  'DB-C2: some time zone is always on the cutoff date, so it is the latest local date on Earth');

INSERT INTO public.personnel (id, organization_id, group_id, rank, first_name, last_name, slug)
VALUES (pg_temp.u(306), pg_temp.u(101), pg_temp.u(202), 'SPC', 'Cutoff', 'Person', 'invariant-cutoff-person');
CREATE TEMP TABLE real_cutoff ON COMMIT DROP AS
  SELECT pg_get_functiondef('calendar_private.latest_local_date(timestamp with time zone)'::regprocedure) AS definition;
CREATE OR REPLACE FUNCTION calendar_private.latest_local_date(p_at timestamp with time zone) RETURNS date
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$ SELECT DATE '2001-05-10' $$;
INSERT INTO public.daily_assignments (id, organization_id, assignment_type_id, date, assignee_id) VALUES
  (pg_temp.u(931), pg_temp.u(101), pg_temp.u(401), '2001-05-09', pg_temp.u(306)::text),
  (pg_temp.u(932), pg_temp.u(101), pg_temp.u(401), '2001-05-10', pg_temp.u(306)::text),
  (pg_temp.u(933), pg_temp.u(101), pg_temp.u(401), '2001-05-11', pg_temp.u(306)::text);
DELETE FROM public.personnel WHERE id = pg_temp.u(306);
DO $$ BEGIN EXECUTE (SELECT definition FROM real_cutoff); END $$;
SELECT results_eq(
  $$ SELECT id FROM public.daily_assignments WHERE id IN (pg_temp.u(931), pg_temp.u(932), pg_temp.u(933)) ORDER BY id $$,
  $$ VALUES (pg_temp.u(931)), (pg_temp.u(932)) $$,
  'DB-C2: deleting a Person keeps the cutoff day and the day before it, and removes the day after it');

SELECT throws_ok(
  $$ INSERT INTO public.daily_assignments (organization_id, assignment_type_id, date, assignee_id)
     VALUES (pg_temp.u(101), pg_temp.u(401), pg_temp.ahead(120), pg_temp.u(399)::text) $$,
  '23503', 'The assignee of a daily assignment must be a Person or Group of its Organization',
  'DB-C2: a writer that bypasses row security cannot name an assignee that does not exist');
SELECT throws_ok(
  $$ INSERT INTO public.daily_assignments (organization_id, assignment_type_id, date, assignee_id)
     VALUES (pg_temp.u(101), pg_temp.u(401), pg_temp.ahead(120), pg_temp.u(311)::text) $$,
  '23503', 'The assignee of a daily assignment must be a Person or Group of its Organization',
  'DB-C2: a writer that bypasses row security cannot name a Person of another Organization');
SELECT throws_ok(
  $$ UPDATE public.daily_assignments SET assignee_id = pg_temp.u(399)::text
     WHERE organization_id = pg_temp.u(101) AND date = pg_temp.ahead(60) $$,
  '23503', 'The assignee of a daily assignment must be a Person or Group of its Organization',
  'DB-C2: moving a daily assignment to an assignee that does not exist is refused');
SELECT throws_ok(
  $$ INSERT INTO public.daily_assignments (organization_id, assignment_type_id, date, assignee_id)
     VALUES (pg_temp.u(101), pg_temp.u(402), pg_temp.ahead(120), pg_temp.u(301)::text) $$,
  '23503', 'The assignee of a daily assignment must be a Person or Group of its Organization',
  'DB-C2: a Group lane cannot name a Person');
SELECT throws_ok(
  $$ INSERT INTO public.daily_assignments (organization_id, assignment_type_id, date, assignee_id)
     VALUES (pg_temp.u(101), pg_temp.u(401), pg_temp.ahead(120), pg_temp.u(201)::text) $$,
  '23503', 'The assignee of a daily assignment must be a Person or Group of its Organization',
  'DB-C2: a Person lane cannot name a Group');
SELECT throws_ok(
  $$ UPDATE public.daily_assignments SET assignment_type_id = pg_temp.u(402)
     WHERE organization_id = pg_temp.u(101) AND date = pg_temp.ahead(60) $$,
  '23503', 'The assignee of a daily assignment must be a Person or Group of its Organization',
  'DB-C2: a future daily assignment cannot move to a lane of the other kind');
SELECT lives_ok(
  $$ UPDATE public.daily_assignments SET assignment_type_id = pg_temp.u(401)
     WHERE organization_id = pg_temp.u(101) AND date = pg_temp.ahead(60) $$,
  'DB-C2: an update that leaves the assignee alone does not need it to be looked up');
SET LOCAL ROLE service_role;
SELECT throws_ok(
  $$ UPDATE public.daily_assignments SET date = pg_temp.ahead(75) WHERE id = pg_temp.u(932) $$,
  '23503', 'The assignee of a daily assignment must be a Person or Group of its Organization',
  'DB-C2: a date change cannot move a retained assignment with no assignee past the cutoff');
SELECT lives_ok(
  $$ UPDATE public.daily_assignments SET date = pg_temp.ahead(-5) WHERE id = pg_temp.u(932) $$,
  'DB-C2: a retained assignment with no assignee can move between earlier days');
SELECT lives_ok(
  $$ UPDATE public.daily_assignments SET date = pg_temp.ahead(0) WHERE id = pg_temp.u(931) $$,
  'DB-C2: a retained assignment with no assignee can move to the cutoff day');
SELECT lives_ok(
  $$ UPDATE public.daily_assignments SET date = pg_temp.ahead(62)
     WHERE organization_id = pg_temp.u(101) AND date = pg_temp.ahead(60) $$,
  'DB-C2: a future assignment whose Person exists can change date');
RESET ROLE;
SELECT results_eq(
  $$ SELECT id, date FROM public.daily_assignments WHERE id IN (pg_temp.u(931), pg_temp.u(932)) ORDER BY id $$,
  $$ VALUES (pg_temp.u(931), pg_temp.ahead(0)), (pg_temp.u(932), pg_temp.ahead(-5)) $$,
  'DB-C2: the refused move changed nothing and the allowed moves landed');
SELECT results_eq(
  $$ SELECT assignee_id FROM public.daily_assignments
     WHERE organization_id = pg_temp.u(101) AND assignment_type_id = pg_temp.u(401) AND date = pg_temp.ahead(62) $$,
  $$ VALUES (pg_temp.u(302)::text) $$,
  'DB-C2: the living assignment moved with its assignee');

INSERT INTO public.personnel (id, organization_id, group_id, rank, first_name, last_name, slug) VALUES
  (pg_temp.u(350), pg_temp.u(101), pg_temp.u(202), 'SPC', 'Shared', 'Leaver', 'invariant-shared-leaver'),
  (pg_temp.u(351), pg_temp.u(101), pg_temp.u(202), 'SPC', 'Shared', 'Stayer', 'invariant-shared-stayer');
INSERT INTO public.groups (id, organization_id, name) VALUES
  (pg_temp.u(350), pg_temp.u(101), 'Shares a Person who leaves'),
  (pg_temp.u(351), pg_temp.u(101), 'Shares a Person who stays'),
  (pg_temp.u(353), pg_temp.u(101), 'Held a lane before it changed');
INSERT INTO public.assignment_types (id, organization_id, name, short_name, assign_to)
VALUES (pg_temp.u(404), pg_temp.u(101), 'Switched Duty', 'SW', 'group');
INSERT INTO public.daily_assignments (id, organization_id, assignment_type_id, date, assignee_id) VALUES
  (pg_temp.u(951), pg_temp.u(101), pg_temp.u(401), pg_temp.ahead(70), pg_temp.u(350)::text),
  (pg_temp.u(952), pg_temp.u(101), pg_temp.u(402), pg_temp.ahead(70), pg_temp.u(350)::text),
  (pg_temp.u(953), pg_temp.u(101), pg_temp.u(401), pg_temp.ahead(71), pg_temp.u(351)::text),
  (pg_temp.u(954), pg_temp.u(101), pg_temp.u(402), pg_temp.ahead(71), pg_temp.u(351)::text),
  (pg_temp.u(955), pg_temp.u(101), pg_temp.u(404), pg_temp.ahead(72), pg_temp.u(353)::text);
UPDATE public.assignment_types SET assign_to = 'personnel' WHERE id = pg_temp.u(404);
DELETE FROM public.personnel WHERE id = pg_temp.u(350);
SELECT results_eq(
  $$ SELECT id FROM public.daily_assignments WHERE id IN (pg_temp.u(951), pg_temp.u(952)) $$,
  $$ VALUES (pg_temp.u(952)) $$,
  'DB-C2: deleting a Person keeps the duty of a Group that shares its id');
SELECT throws_ok(
  $$ INSERT INTO public.daily_assignments (organization_id, assignment_type_id, date, assignee_id)
     VALUES (pg_temp.u(101), pg_temp.u(401), pg_temp.ahead(120), pg_temp.u(350)::text) $$,
  '23503', 'The assignee of a daily assignment must be a Person or Group of its Organization',
  'DB-C2: a Group that shares a deleted Person''s id does not stand in for the Person');
DELETE FROM public.groups WHERE id = pg_temp.u(351);
SELECT results_eq(
  $$ SELECT id FROM public.daily_assignments WHERE id IN (pg_temp.u(953), pg_temp.u(954)) $$,
  $$ VALUES (pg_temp.u(953)) $$,
  'DB-C2: deleting a Group keeps the duty of a Person that shares its id');
DELETE FROM public.groups WHERE id = pg_temp.u(353);
SELECT is_empty(
  $$ SELECT id FROM public.daily_assignments WHERE id = pg_temp.u(955) $$,
  'DB-C2: deleting a Group removes its duty left in a lane that changed to Personnel');

SELECT pg_temp.act(1);
SET LOCAL ROLE authenticated;
SELECT lives_ok(
  $$ SELECT * FROM public.replace_daily_assignment_slots(pg_temp.u(101), ARRAY[]::date[],
       jsonb_build_array(jsonb_build_object('date', pg_temp.ahead(30), 'assignment_type_id', pg_temp.u(401), 'assignee_id', pg_temp.u(301)::text))) $$,
  'DB-C2: the owner assigns someone to the slot the deleted Person held');
SELECT lives_ok(
  $$ INSERT INTO public.daily_assignments (organization_id, assignment_type_id, date, assignee_id)
     VALUES (pg_temp.u(101), pg_temp.u(402), pg_temp.ahead(30), pg_temp.u(201)::text) $$,
  'DB-C2: the owner assigns a Group to the slot the deleted Group held');
RESET ROLE;
SELECT is(
  (SELECT count(*)::integer FROM public.daily_assignments WHERE organization_id = pg_temp.u(101) AND date = pg_temp.ahead(30)),
  2, 'DB-C2: both freed slots hold their new assignees');

SELECT pg_temp.act(3);
SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$ SELECT calendar_private.lock_daily_assignment_assignees(pg_temp.u(101), ARRAY[pg_temp.u(301)::text], ARRAY[]::text[]) $$,
  '42501', 'Calendar assignment operation is not allowed',
  'DB-C2: a viewer cannot lock assignees by calling the lock directly');
RESET ROLE;

INSERT INTO public.personnel (id, organization_id, group_id, rank, first_name, last_name, slug) VALUES
  (pg_temp.u(307), pg_temp.u(101), pg_temp.u(202), 'SPC', 'Departing', 'Swapper', 'invariant-departing-swapper'),
  (pg_temp.u(308), pg_temp.u(101), pg_temp.u(202), 'SPC', 'Staying', 'Swapper', 'invariant-staying-swapper');
INSERT INTO public.assignment_types (id, organization_id, name, short_name, assign_to)
VALUES (pg_temp.u(403), pg_temp.u(101), 'Swapped Duty', 'SD', 'personnel');
INSERT INTO public.daily_assignments (organization_id, assignment_type_id, date, assignee_id) VALUES
  (pg_temp.u(101), pg_temp.u(403), (now() AT TIME ZONE 'UTC')::date - 1, pg_temp.u(307)::text),
  (pg_temp.u(101), pg_temp.u(403), pg_temp.ahead(90), pg_temp.u(308)::text);
SELECT pg_temp.act(1);
SET LOCAL ROLE authenticated;
SELECT lives_ok(
  $$ SELECT public.swap_roster_days(pg_temp.u(101), pg_temp.u(403),
       (now() AT TIME ZONE 'UTC')::date - 1, pg_temp.u(307)::text, pg_temp.ahead(90), pg_temp.u(308)::text,
       (now() AT TIME ZONE 'UTC')::date - 1) $$,
  'DB-C2: the owner swaps a day that will be past with a future day');
SELECT results_eq(
  $$ SELECT first_held_by, second_held_by FROM public.roster_swaps WHERE assignment_type_id = pg_temp.u(403) $$,
  $$ VALUES (pg_temp.u(307)::text, pg_temp.u(308)::text) $$,
  'DB-C2: while the swap stands the earlier day is credited to the Person who traded it away');
SELECT public.archive_personnel(pg_temp.u(101), ARRAY[pg_temp.u(307)], '2030-01-01T00:00:00Z');
DELETE FROM public.personnel WHERE id = pg_temp.u(307);
RESET ROLE;
SELECT results_eq(
  $$ SELECT date, assignee_id FROM public.daily_assignments WHERE assignment_type_id = pg_temp.u(403) $$,
  $$ VALUES ((now() AT TIME ZONE 'UTC')::date - 1, pg_temp.u(308)::text) $$,
  'DB-C2: deleting a swapper removes their own future day and keeps the served day with who served it');
SELECT is_empty(
  $$ SELECT id FROM public.roster_swaps WHERE assignment_type_id = pg_temp.u(403) $$,
  'DB-C2: the swap ends, so the served day is credited to the Soldier who served it');

INSERT INTO public.personnel (id, organization_id, group_id, rank, first_name, last_name, slug) VALUES
  (pg_temp.u(309), pg_temp.u(101), pg_temp.u(202), 'SPC', 'Keeps', 'Duty', 'invariant-swap-keeps'),
  (pg_temp.u(310), pg_temp.u(101), pg_temp.u(202), 'SPC', 'Leaves', 'Duty', 'invariant-swap-leaves'),
  (pg_temp.u(312), pg_temp.u(101), pg_temp.u(202), 'SPC', 'Next', 'Duty', 'invariant-swap-next'),
  (pg_temp.u(313), pg_temp.u(101), pg_temp.u(202), 'SPC', 'Unrelated', 'Duty', 'invariant-swap-unrelated');
INSERT INTO public.assignment_types (id, organization_id, name, short_name, assign_to) VALUES
  (pg_temp.u(405), pg_temp.u(101), 'Cutoff Duty', 'CD', 'personnel'),
  (pg_temp.u(406), pg_temp.u(101), 'Yesterday Duty', 'YD', 'personnel'),
  (pg_temp.u(407), pg_temp.u(101), 'Older Duty', 'OD', 'personnel'),
  (pg_temp.u(408), pg_temp.u(101), 'Shared Id Duty', 'ID', 'personnel');
INSERT INTO public.daily_assignments (organization_id, assignment_type_id, date, assignee_id) VALUES
  (pg_temp.u(101), pg_temp.u(405), pg_temp.ahead(0), pg_temp.u(309)::text),
  (pg_temp.u(101), pg_temp.u(405), pg_temp.ahead(1), pg_temp.u(310)::text),
  (pg_temp.u(101), pg_temp.u(405), pg_temp.ahead(2), pg_temp.u(312)::text);
SELECT pg_temp.act(1);
SET LOCAL ROLE authenticated;
SELECT lives_ok(
  $$ SELECT public.swap_roster_days(pg_temp.u(101), pg_temp.u(405),
       pg_temp.ahead(0), pg_temp.u(309)::text, pg_temp.ahead(1), pg_temp.u(310)::text, (now() AT TIME ZONE 'UTC')::date) $$,
  'DB-C2: the owner swaps the cutoff day with the day after it');
RESET ROLE;
INSERT INTO public.roster_swaps (organization_id, assignment_type_id, first_date, first_held_by, first_source,
  second_date, second_held_by, second_source) VALUES
  (pg_temp.u(101), pg_temp.u(406), (now() AT TIME ZONE 'UTC')::date - 1, pg_temp.u(310)::text, 'manual',
   pg_temp.ahead(20), pg_temp.u(312)::text, 'manual'),
  (pg_temp.u(101), pg_temp.u(407), (now() AT TIME ZONE 'UTC')::date - 2, pg_temp.u(310)::text, 'manual',
   pg_temp.ahead(21), pg_temp.u(312)::text, 'manual'),
  (pg_temp.u(101), pg_temp.u(408), pg_temp.ahead(22), pg_temp.u(312)::text, 'manual',
   pg_temp.ahead(23), pg_temp.u(309)::text, 'manual');
DELETE FROM public.personnel WHERE id = pg_temp.u(310);
SELECT results_eq(
  $$ SELECT date, assignee_id FROM public.daily_assignments WHERE assignment_type_id = pg_temp.u(405) ORDER BY date $$,
  $$ VALUES (pg_temp.ahead(0), pg_temp.u(310)::text), (pg_temp.ahead(1), pg_temp.u(309)::text),
       (pg_temp.ahead(2), pg_temp.u(312)::text) $$,
  'DB-C2: deleting the Person who traded onto the cutoff day leaves every day as it was');
SELECT results_eq(
  $$ SELECT assignment_type_id FROM public.roster_swaps
     WHERE assignment_type_id IN (pg_temp.u(405), pg_temp.u(406), pg_temp.u(407), pg_temp.u(408))
     ORDER BY assignment_type_id $$,
  $$ VALUES (pg_temp.u(407)), (pg_temp.u(408)) $$,
  'DB-C2: the deletion retires each swap of that Person that could still be undone, and keeps an older one as history');
INSERT INTO public.groups (id, organization_id, name) VALUES (pg_temp.u(312), pg_temp.u(101), 'Shares a swapper id');
DELETE FROM public.groups WHERE id = pg_temp.u(312);
SELECT results_eq(
  $$ SELECT first_held_by FROM public.roster_swaps WHERE assignment_type_id = pg_temp.u(408) $$,
  $$ VALUES (pg_temp.u(312)::text) $$,
  'DB-C2: deleting a Group that shares a swapper id keeps the swap');
SELECT pg_temp.act(1);
SET LOCAL ROLE authenticated;
SELECT lives_ok(
  $$ SELECT public.swap_roster_days(pg_temp.u(101), pg_temp.u(405),
       pg_temp.ahead(1), pg_temp.u(309)::text, pg_temp.ahead(2), pg_temp.u(312)::text, (now() AT TIME ZONE 'UTC')::date) $$,
  'DB-C2: the day left by the retired swap can be swapped again');
RESET ROLE;
DELETE FROM public.personnel WHERE id = pg_temp.u(313);
SELECT pg_temp.act(1);
SET LOCAL ROLE authenticated;
SELECT lives_ok(
  $$ SELECT public.undo_roster_swap(pg_temp.u(101), s.id, (now() AT TIME ZONE 'UTC')::date)
     FROM public.roster_swaps AS s WHERE s.assignment_type_id = pg_temp.u(405) $$,
  'DB-C2: a swap whose original holders both remain is still undone after another deletion');
RESET ROLE;
SELECT results_eq(
  $$ SELECT date, assignee_id FROM public.daily_assignments WHERE assignment_type_id = pg_temp.u(405) ORDER BY date $$,
  $$ VALUES (pg_temp.ahead(0), pg_temp.u(310)::text), (pg_temp.ahead(1), pg_temp.u(309)::text),
       (pg_temp.ahead(2), pg_temp.u(312)::text) $$,
  'DB-C2: the undo returns both days to their holders');
SELECT is_empty(
  $$ SELECT id FROM public.roster_swaps WHERE assignment_type_id = pg_temp.u(405) $$,
  'DB-C2: the undone swap is gone');

INSERT INTO public.daily_assignments (organization_id, assignment_type_id, date, assignee_id)
VALUES (pg_temp.u(101), pg_temp.u(402), pg_temp.ahead(45), pg_temp.u(203)::text);
SELECT throws_ok(
  $$ UPDATE public.organization_memberships SET access_scope_group_ids = ARRAY[pg_temp.u(211)]
     WHERE organization_id = pg_temp.u(101) AND user_id = pg_temp.u(3) $$,
  '23503', 'Access scope Groups must belong to the Organization',
  'DB-C3: a membership write that names a Group of another Organization is refused');
SELECT pg_temp.act(1);
SET LOCAL ROLE authenticated;
SELECT throws_ok(
  $$ UPDATE public.groups SET organization_id = pg_temp.u(102) WHERE id = pg_temp.u(203) $$,
  '23514', 'A Group cannot move to another Organization',
  'DB-C3: an owner of both Organizations cannot move Group Gamma from A to B');
RESET ROLE;
SELECT results_eq(
  $$ SELECT name, organization_id FROM public.groups WHERE id = pg_temp.u(203) $$,
  $$ VALUES ('Gamma'::text, pg_temp.u(101)) $$,
  'DB-C3: Gamma still belongs to A after the refused move');
SELECT results_eq(
  $$ SELECT m.access_scope_group_ids, g.organization_id
     FROM public.organization_memberships m JOIN public.groups g ON g.id = ANY (m.access_scope_group_ids)
     WHERE m.organization_id = pg_temp.u(101) AND m.user_id = pg_temp.u(3) $$,
  $$ VALUES (ARRAY[pg_temp.u(203)], pg_temp.u(101)) $$,
  'DB-C3: the A membership is still scoped to a Group of A');
SELECT results_eq(
  $$ SELECT a.organization_id, g.organization_id FROM public.daily_assignments a
     JOIN public.groups g ON g.id::text = a.assignee_id
     WHERE a.assignment_type_id = pg_temp.u(402) AND a.date = pg_temp.ahead(45) $$,
  $$ VALUES (pg_temp.u(101), pg_temp.u(101)) $$,
  'DB-C3: an A daily assignment still names a Group of A');
SELECT pg_temp.act(1);
SET LOCAL ROLE authenticated;
SELECT lives_ok(
  $$ UPDATE public.groups SET name = 'Gamma Renamed', organization_id = pg_temp.u(101) WHERE id = pg_temp.u(203) $$,
  'DB-C3: a Group can still be renamed, and written with the Organization it already has');
RESET ROLE;
SELECT results_eq(
  $$ SELECT name, organization_id FROM public.groups WHERE id = pg_temp.u(203) $$,
  $$ VALUES ('Gamma Renamed'::text, pg_temp.u(101)) $$,
  'DB-C3: the renamed Group belongs to A');

CREATE OR REPLACE FUNCTION calendar_private.latest_local_date(p_at timestamp with time zone) RETURNS date
    LANGUAGE plpgsql VOLATILE
    SET search_path TO ''
    AS $$
BEGIN
  PERFORM pg_catalog.set_config('invariants.cutoff_reads',
    (pg_catalog.current_setting('invariants.cutoff_reads')::integer + 1)::text, true);
  RETURN CASE WHEN p_at > pg_catalog.statement_timestamp() THEN DATE '2000-01-01' ELSE DATE '9999-01-01' END;
END;
$$;
INSERT INTO public.personnel (id, organization_id, group_id, rank, first_name, last_name, slug)
VALUES (pg_temp.u(307), pg_temp.u(101), pg_temp.u(202), 'SPC', 'Clock', 'Person', 'invariant-clock-person');
INSERT INTO public.daily_assignments (id, organization_id, assignment_type_id, date, assignee_id) VALUES
  (pg_temp.u(941), pg_temp.u(101), pg_temp.u(401), '2001-01-01', pg_temp.u(307)::text),
  (pg_temp.u(942), pg_temp.u(101), pg_temp.u(401), '2001-01-02', pg_temp.u(307)::text);
SELECT set_config('invariants.cutoff_reads', '0', true);
DELETE FROM public.personnel WHERE id = pg_temp.u(307);
SELECT is(
  (SELECT count(*)::integer FROM public.daily_assignments WHERE id IN (pg_temp.u(941), pg_temp.u(942))),
  0, 'DB-C2: the cutoff comes from the clock when the cleanup runs, not from when the deleting statement began');
SELECT is(current_setting('invariants.cutoff_reads'), '1',
  'DB-C2: one deletion reads the cutoff once, so every row it removes is judged by the same date');

SELECT * FROM finish();
ROLLBACK;
