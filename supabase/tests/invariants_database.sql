BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SELECT no_plan();
SET LOCAL TIME ZONE 'UTC';

CREATE FUNCTION pg_temp.u(n bigint) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
  SELECT ('d81e0000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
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
           AND pg_get_constraintdef(k.oid) ~ ('\m' || b.attname || '\M')) $$,
  'DB-P2: every start/end date pair has a CHECK naming both columns');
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
   WHERE conrelid = 'public.rating_scheme_entries'::regclass AND contype = 'c' AND NOT convalidated
     AND conname IN ('rating_scheme_entries_period_order_check', 'rating_scheme_entries_no_self_rating_check')),
  2, 'DB-C1: both Rating Scheme constraints are NOT VALID so stored rows that already break a rule do not block the migration');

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
  (pg_temp.u(101), pg_temp.u(401), '2029-05-01', pg_temp.u(302)::text),
  (pg_temp.u(101), pg_temp.u(401), '2029-05-02', pg_temp.u(301)::text);
SELECT pg_temp.act(2);
SET LOCAL ROLE authenticated;
SELECT set_eq(
  $$ SELECT id FROM public.personnel WHERE organization_id IN (pg_temp.u(101), pg_temp.u(102)) $$,
  $$ VALUES (pg_temp.u(301)), (pg_temp.u(303)) $$,
  'DB-P5: the Alpha-scoped editor sees only Alpha Personnel');
SELECT set_eq(
  $$ SELECT assignee_id FROM public.daily_assignments WHERE organization_id = pg_temp.u(101) AND date BETWEEN '2029-05-01' AND '2029-05-02' $$,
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
  (pg_temp.u(101), pg_temp.u(401), '2029-03-01', pg_temp.u(303)::text),
  (pg_temp.u(101), pg_temp.u(402), '2029-03-01', pg_temp.u(204)::text),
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
  (SELECT count(*)::integer FROM public.daily_assignments WHERE organization_id = pg_temp.u(101) AND date = '2029-03-01'),
  0, 'DB-C2: deleting a Person and a Group removes the daily assignments, dated today or later, that named them');
SELECT is(
  (SELECT count(*)::integer FROM public.daily_assignments WHERE organization_id = pg_temp.u(101) AND date = '2020-03-01'),
  2, 'DB-C2: daily assignments of earlier days stay as served duty');
SELECT results_eq(
  $$ SELECT assignee_id FROM public.daily_assignments
     WHERE organization_id = pg_temp.u(101) AND date IN ('2029-05-01', '2029-05-02') ORDER BY date $$,
  $$ VALUES (pg_temp.u(302)::text), (pg_temp.u(301)::text) $$,
  'DB-C2: daily assignments of Personnel who were not deleted are kept');
SELECT pg_temp.act(1);
SET LOCAL ROLE authenticated;
SELECT lives_ok(
  $$ SELECT * FROM public.replace_daily_assignment_slots(pg_temp.u(101), ARRAY[]::date[],
       jsonb_build_array(jsonb_build_object('date', '2029-03-01', 'assignment_type_id', pg_temp.u(401), 'assignee_id', pg_temp.u(301)::text))) $$,
  'DB-C2: the owner assigns someone to the slot the deleted Person held');
SELECT lives_ok(
  $$ INSERT INTO public.daily_assignments (organization_id, assignment_type_id, date, assignee_id)
     VALUES (pg_temp.u(101), pg_temp.u(402), '2029-03-01', pg_temp.u(201)::text) $$,
  'DB-C2: the owner assigns a Group to the slot the deleted Group held');
RESET ROLE;
SELECT is(
  (SELECT count(*)::integer FROM public.daily_assignments WHERE organization_id = pg_temp.u(101) AND date = '2029-03-01'),
  2, 'DB-C2: both freed slots hold their new assignees');

INSERT INTO public.daily_assignments (organization_id, assignment_type_id, date, assignee_id)
VALUES (pg_temp.u(101), pg_temp.u(402), '2029-04-01', pg_temp.u(203)::text);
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
     WHERE a.assignment_type_id = pg_temp.u(402) AND a.date = '2029-04-01' $$,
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

SELECT * FROM finish();
ROLLBACK;
