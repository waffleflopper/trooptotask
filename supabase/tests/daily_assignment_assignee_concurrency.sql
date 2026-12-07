BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SELECT no_plan();

SELECT dblink_connect(name, 'hostaddr=' || host(inet_server_addr()) || ' port=' || current_setting('port') ||
  ' user=postgres password=postgres dbname=' || current_database() || ' application_name=t3_assignee_' || name)
FROM (VALUES ('fixture'), ('deleter'), ('saver'), ('blocker')) connections(name);
SELECT dblink_exec(name, $$SET statement_timeout='30s'$$)
FROM (VALUES ('deleter'), ('saver')) connections(name);

SELECT dblink_exec('fixture', $cleanup$
  DELETE FROM public.organizations WHERE id='a5510000-0000-4000-8000-000000000101';
  DELETE FROM auth.users WHERE id='a5510000-0000-4000-8000-000000000001';
$cleanup$);
SELECT dblink_exec('fixture', $fixture$
  INSERT INTO auth.users(id,email) VALUES
    ('a5510000-0000-4000-8000-000000000001','assignee-race-owner@example.test');
  INSERT INTO public.organizations(id,name,created_by) VALUES
    ('a5510000-0000-4000-8000-000000000101','Assignee Race','a5510000-0000-4000-8000-000000000001');
  INSERT INTO public.organization_memberships(
    organization_id,user_id,role,member_preset,capability_overrides,access_scope_kind,access_scope_group_ids
  ) VALUES
    ('a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000001','owner','editor','{}',
     'organization',ARRAY[]::uuid[]);
  INSERT INTO public.groups(id,organization_id,name) VALUES
    ('a5510000-0000-4000-8000-000000000201','a5510000-0000-4000-8000-000000000101','Deleted Group'),
    ('a5510000-0000-4000-8000-000000000202','a5510000-0000-4000-8000-000000000101','Kept Group'),
    ('a5510000-0000-4000-8000-000000000203','a5510000-0000-4000-8000-000000000101','Deleted Mover Group');
  INSERT INTO public.personnel(id,organization_id,group_id,rank,first_name,last_name,mos,slug) VALUES
    ('a5510000-0000-4000-8000-000000000301','a5510000-0000-4000-8000-000000000101',
     'a5510000-0000-4000-8000-000000000202','SGT','Deleted','Person','68W','assignee-race-deleted');
  INSERT INTO public.assignment_types(id,organization_id,name,short_name,assign_to) VALUES
    ('a5510000-0000-4000-8000-000000000401','a5510000-0000-4000-8000-000000000101','Staff','STF','personnel'),
    ('a5510000-0000-4000-8000-000000000402','a5510000-0000-4000-8000-000000000101','Group Duty','GD','group');
  INSERT INTO public.daily_assignments(id,organization_id,assignment_type_id,date,assignee_id) VALUES
    ('a5510000-0000-4000-8000-000000000501','a5510000-0000-4000-8000-000000000101',
     'a5510000-0000-4000-8000-000000000402','2430-06-03','a5510000-0000-4000-8000-000000000202');
$fixture$);

CREATE FUNCTION pg_temp.assignee_waits(waiter text, blocker text) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE deadline timestamptz := clock_timestamp() + interval '5 seconds';
BEGIN
  LOOP
    PERFORM pg_stat_clear_snapshot();
    IF EXISTS (
      SELECT 1 FROM pg_stat_activity AS w JOIN pg_stat_activity AS b ON b.pid = ANY(pg_blocking_pids(w.pid))
      WHERE w.application_name = 't3_assignee_' || waiter AND b.application_name = 't3_assignee_' || blocker
        AND w.wait_event_type = 'Lock'
    ) THEN RETURN true; END IF;
    IF clock_timestamp() >= deadline THEN RETURN false; END IF;
    PERFORM pg_sleep(0.01);
  END LOOP;
END $$;

CREATE FUNCTION pg_temp.assignee_session(connection_name text) RETURNS void LANGUAGE plpgsql AS $fn$
BEGIN
  PERFORM dblink_exec(connection_name, 'BEGIN');
  PERFORM dblink_exec(connection_name, 'SET LOCAL ROLE authenticated');
  PERFORM dblink_exec(connection_name,
    $$SET LOCAL request.jwt.claim.sub='a5510000-0000-4000-8000-000000000001'$$);
END $fn$;

CREATE FUNCTION pg_temp.assignee_outcome(connection_name text) RETURNS text LANGUAGE plpgsql AS $fn$
DECLARE outcome text := 'OK';
BEGIN
  BEGIN
    PERFORM * FROM dblink_get_result(connection_name) AS result(value text);
  EXCEPTION WHEN OTHERS THEN
    outcome := SQLSTATE || ' ' || SQLERRM;
  END;
  PERFORM * FROM dblink_get_result(connection_name) AS result(value text);
  RETURN outcome;
END $fn$;

SELECT dblink_exec('deleter', 'BEGIN');
SELECT is((SELECT deleted FROM dblink('deleter', $call$
  WITH removed AS (
    DELETE FROM public.groups WHERE id='a5510000-0000-4000-8000-000000000201' RETURNING id
  ) SELECT count(*)::integer FROM removed
$call$) AS result(deleted integer)), 1, 'the deleter removes a Group and has not committed');
SELECT pg_temp.assignee_session('saver');
SELECT dblink_send_query('saver', $call$
  SELECT count(*)::integer FROM public.replace_daily_assignment_slots(
    'a5510000-0000-4000-8000-000000000101', '{}'::date[],
    '[{"date":"2430-06-01","assignment_type_id":"a5510000-0000-4000-8000-000000000402","assignee_id":"a5510000-0000-4000-8000-000000000201"}]'::jsonb)
$call$);
SELECT ok(pg_temp.assignee_waits('saver', 'deleter'),
  'a calendar save that still sees the Group waits for the uncommitted deletion');
SELECT dblink_exec('deleter', 'COMMIT');
SELECT is(pg_temp.assignee_outcome('saver'), '23503 The assignee of a daily assignment must be a Person or Group of its Organization',
  'once the deletion commits the save finds no Group and is refused');
SELECT dblink_exec('saver', 'ROLLBACK');
SELECT is((SELECT remaining FROM dblink('fixture', $query$
  SELECT count(*)::integer FROM public.daily_assignments
  WHERE organization_id='a5510000-0000-4000-8000-000000000101'
    AND assignee_id='a5510000-0000-4000-8000-000000000201'
$query$) AS result(remaining integer)), 0, 'no daily assignment names the deleted Group');

SELECT pg_temp.assignee_session('saver');
SELECT is((SELECT saved FROM dblink('saver', $call$
  SELECT count(*)::integer FROM public.replace_daily_assignment_slots(
    'a5510000-0000-4000-8000-000000000101', '{}'::date[],
    '[{"date":"2430-06-02","assignment_type_id":"a5510000-0000-4000-8000-000000000401","assignee_id":"a5510000-0000-4000-8000-000000000301"}]'::jsonb)
$call$) AS result(saved integer)), 1, 'a calendar save of a Person has not committed');
SELECT dblink_exec('deleter', 'BEGIN');
SELECT dblink_send_query('deleter', $call$
  WITH removed AS (
    DELETE FROM public.personnel WHERE id='a5510000-0000-4000-8000-000000000301' RETURNING id
  ) SELECT count(*)::integer FROM removed
$call$);
SELECT ok(pg_temp.assignee_waits('deleter', 'saver'),
  'deleting a Person waits for a save that has locked them');
SELECT dblink_exec('saver', 'COMMIT');
SELECT is((SELECT deleted FROM dblink_get_result('deleter') AS result(deleted integer)), 1,
  'the deletion that waited completes');
SELECT * FROM dblink_get_result('deleter') AS result(deleted integer);
SELECT dblink_exec('deleter', 'COMMIT');
SELECT is((SELECT remaining FROM dblink('fixture', $query$
  SELECT count(*)::integer FROM public.daily_assignments
  WHERE organization_id='a5510000-0000-4000-8000-000000000101'
    AND assignee_id='a5510000-0000-4000-8000-000000000301'
$query$) AS result(remaining integer)), 0,
  'the deletion that waited removes the assignment the save committed');
SELECT is((SELECT remaining FROM dblink('fixture', $query$
  SELECT count(*)::integer FROM public.personnel WHERE id='a5510000-0000-4000-8000-000000000301'
$query$) AS result(remaining integer)), 0, 'the Person is deleted');

SELECT dblink_exec('deleter', 'BEGIN');
SELECT is((SELECT deleted FROM dblink('deleter', $call$
  WITH removed AS (
    DELETE FROM public.groups WHERE id='a5510000-0000-4000-8000-000000000203' RETURNING id
  ) SELECT count(*)::integer FROM removed
$call$) AS result(deleted integer)), 1, 'the deleter removes a second Group and has not committed');
SELECT pg_temp.assignee_session('saver');
SELECT dblink_send_query('saver', $call$
  WITH changed AS (
    UPDATE public.daily_assignments SET assignee_id='a5510000-0000-4000-8000-000000000203'
    WHERE id='a5510000-0000-4000-8000-000000000501' RETURNING id
  ) SELECT count(*)::integer FROM changed
$call$);
SELECT ok(pg_temp.assignee_waits('saver', 'deleter'),
  'moving an assignment to a Group that is being deleted waits for the deletion');
SELECT dblink_exec('deleter', 'COMMIT');
SELECT is(pg_temp.assignee_outcome('saver'), '23503 The assignee of a daily assignment must be a Person or Group of its Organization',
  'the move is refused once the deletion commits');
SELECT dblink_exec('saver', 'ROLLBACK');
SELECT is((SELECT kept FROM dblink('fixture', $query$
  SELECT assignee_id FROM public.daily_assignments WHERE id='a5510000-0000-4000-8000-000000000501'
$query$) AS result(kept text)), 'a5510000-0000-4000-8000-000000000202',
  'the assignment keeps the Group it already named');

SELECT dblink_exec('fixture', $fixture$
  INSERT INTO public.groups(id,organization_id,name) VALUES
    ('a5510000-0000-4000-8000-000000000205','a5510000-0000-4000-8000-000000000101','Nested Parent'),
    ('a5510000-0000-4000-8000-000000000206','a5510000-0000-4000-8000-000000000101','Saved First Group');
  INSERT INTO public.groups(id,organization_id,name,parent_id) VALUES
    ('a5510000-0000-4000-8000-000000000204','a5510000-0000-4000-8000-000000000101','Nested Child','a5510000-0000-4000-8000-000000000205');
  INSERT INTO public.personnel(id,organization_id,group_id,rank,first_name,last_name,mos,slug) VALUES
    ('a5510000-0000-4000-8000-000000000310','a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000205','SGT','Race','Person 310','68W','assignee-race-310'),
    ('a5510000-0000-4000-8000-000000000311','a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000202','SGT','Race','Person 311','68W','assignee-race-311'),
    ('a5510000-0000-4000-8000-000000000312','a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000202','SGT','Race','Person 312','68W','assignee-race-312'),
    ('a5510000-0000-4000-8000-000000000313','a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000202','SGT','Race','Person 313','68W','assignee-race-313'),
    ('a5510000-0000-4000-8000-000000000314','a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000202','SGT','Race','Person 314','68W','assignee-race-314'),
    ('a5510000-0000-4000-8000-000000000315','a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000202','SGT','Race','Person 315','68W','assignee-race-315'),
    ('a5510000-0000-4000-8000-000000000316','a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000202','SGT','Race','Person 316','68W','assignee-race-316');
  UPDATE public.personnel SET archived_at=now() WHERE id='a5510000-0000-4000-8000-000000000312';
  INSERT INTO public.rating_scheme_entries(
    id,organization_id,rated_person_id,eval_type,reviewer_person_id,rating_period_start,rating_period_end) VALUES
    ('a5510000-0000-4000-8000-000000000701','a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000311','NCOER','a5510000-0000-4000-8000-000000000312','2430-01-01','2430-12-31'),
    ('a5510000-0000-4000-8000-000000000702','a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000311','NCOER','a5510000-0000-4000-8000-000000000314','2430-01-01','2430-12-31'),
    ('a5510000-0000-4000-8000-000000000703','a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000311','NCOER','a5510000-0000-4000-8000-000000000315','2430-01-01','2430-12-31'),
    ('a5510000-0000-4000-8000-000000000704','a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000311','NCOER','a5510000-0000-4000-8000-000000000316','2430-01-01','2430-12-31');
  INSERT INTO public.daily_assignments(organization_id,assignment_type_id,date,assignee_id) VALUES
    ('a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000402','2430-07-01','a5510000-0000-4000-8000-000000000205'),
    ('a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000401','2430-07-03','a5510000-0000-4000-8000-000000000312'),
    ('a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000401','2430-08-01','a5510000-0000-4000-8000-000000000313'),
    ('a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000401','2430-08-02','a5510000-0000-4000-8000-000000000313'),
    ('a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000401','2430-09-01','a5510000-0000-4000-8000-000000000314'),
    ('a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000401','2430-09-08','a5510000-0000-4000-8000-000000000311'),
    ('a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000401','2430-10-01','a5510000-0000-4000-8000-000000000311'),
    ('a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000401','2430-10-08','a5510000-0000-4000-8000-000000000315'),
    ('a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000401','2430-11-01','a5510000-0000-4000-8000-000000000316');
  INSERT INTO public.roster_swaps(id,organization_id,assignment_type_id,first_date,first_held_by,first_source,
    second_date,second_held_by,second_source) VALUES
    ('a5510000-0000-4000-8000-000000000801','a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000401','2430-08-02','a5510000-0000-4000-8000-000000000313','manual','2430-08-09','a5510000-0000-4000-8000-000000000311','manual'),
    ('a5510000-0000-4000-8000-000000000802','a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000401','2430-10-01','a5510000-0000-4000-8000-000000000315','manual','2430-10-08','a5510000-0000-4000-8000-000000000311','manual');
$fixture$);
SELECT dblink_exec('blocker', 'BEGIN');
SELECT * FROM dblink('blocker', $call$
  SELECT id::text FROM public.personnel WHERE id='a5510000-0000-4000-8000-000000000310' FOR UPDATE
$call$) AS result(id text);
SELECT pg_temp.assignee_session('deleter');
SELECT dblink_send_query('deleter', $call$
  SELECT public.delete_group_with_reassignment(
    'a5510000-0000-4000-8000-000000000101', 'a5510000-0000-4000-8000-000000000205', 'a5510000-0000-4000-8000-000000000202')
$call$);
SELECT ok(pg_temp.assignee_waits('deleter', 'blocker'),
  'a nested Group deletion holds the parent Group before it reaches any daily assignment');
SELECT pg_temp.assignee_session('saver');
SELECT dblink_send_query('saver', $call$
  SELECT count(*) FROM public.replace_daily_assignment_slots(
    'a5510000-0000-4000-8000-000000000101', '{}'::date[],
    '[{"date":"2430-07-01","assignment_type_id":"a5510000-0000-4000-8000-000000000402","assignee_id":"a5510000-0000-4000-8000-000000000204"},{"date":"2430-07-02","assignment_type_id":"a5510000-0000-4000-8000-000000000402","assignee_id":"a5510000-0000-4000-8000-000000000205"}]'::jsonb)
$call$);
SELECT ok(pg_temp.assignee_waits('saver', 'deleter'),
  'a save of two slots naming both Groups waits for the deletion');
SELECT dblink_exec('blocker', 'ROLLBACK');
SELECT is(pg_temp.assignee_outcome('deleter'), 'OK',
  'the Group deletion is not deadlocked by the save of two slots');
SELECT dblink_exec('deleter', 'COMMIT');
SELECT is(pg_temp.assignee_outcome('saver'), '23503 The assignee of a daily assignment must be a Person or Group of its Organization',
  'the save of two slots is refused once the Group deletion commits');
SELECT dblink_exec('saver', 'ROLLBACK');
SELECT is((SELECT held FROM dblink('fixture', $query$
  SELECT coalesce(string_agg(date::text || '=' || right(assignee_id, 3), ',' ORDER BY date), '')
  FROM public.daily_assignments WHERE organization_id='a5510000-0000-4000-8000-000000000101'
    AND assignee_id IN ('a5510000-0000-4000-8000-000000000204','a5510000-0000-4000-8000-000000000205')
$query$) AS result(held text)), '',
  'no daily assignment names either deleted Group');
SELECT dblink_exec('blocker', 'BEGIN');
SELECT * FROM dblink('blocker', $call$
  SELECT id::text FROM public.rating_scheme_entries WHERE id='a5510000-0000-4000-8000-000000000701' FOR UPDATE
$call$) AS result(id text);
SELECT pg_temp.assignee_session('deleter');
SELECT dblink_send_query('deleter', $call$
  WITH removed AS (
    DELETE FROM public.personnel WHERE id='a5510000-0000-4000-8000-000000000312' RETURNING id
  ) SELECT count(*) FROM removed
$call$);
SELECT ok(pg_temp.assignee_waits('deleter', 'blocker'),
  'an archived Person deletion holds the Person before it reaches any daily assignment');
SELECT pg_temp.assignee_session('saver');
SELECT dblink_send_query('saver', $call$
  SELECT count(*) FROM public.replace_daily_assignment_slots(
    'a5510000-0000-4000-8000-000000000101', '{}'::date[],
    '[{"date":"2430-07-03","assignment_type_id":"a5510000-0000-4000-8000-000000000401","assignee_id":"a5510000-0000-4000-8000-000000000311"},{"date":"2430-07-04","assignment_type_id":"a5510000-0000-4000-8000-000000000401","assignee_id":"a5510000-0000-4000-8000-000000000312"}]'::jsonb)
$call$);
SELECT ok(pg_temp.assignee_waits('saver', 'deleter'),
  'a save of two slots naming the archived Person waits for the deletion');
SELECT dblink_exec('blocker', 'ROLLBACK');
SELECT is(pg_temp.assignee_outcome('deleter'), 'OK',
  'the Person deletion is not deadlocked by the save of two slots');
SELECT dblink_exec('deleter', 'COMMIT');
SELECT is(pg_temp.assignee_outcome('saver'), '23503 The assignee of a daily assignment must be a Person or Group of its Organization',
  'the save of two slots is refused once the Person deletion commits');
SELECT dblink_exec('saver', 'ROLLBACK');
SELECT is((SELECT held FROM dblink('fixture', $query$
  SELECT coalesce(string_agg(date::text || '=' || right(assignee_id, 3), ',' ORDER BY date), '')
  FROM public.daily_assignments WHERE organization_id='a5510000-0000-4000-8000-000000000101'
    AND date IN ('2430-07-03','2430-07-04')
$query$) AS result(held text)), '',
  'the refused save writes neither slot');
SELECT pg_temp.assignee_session('saver');
SELECT is((SELECT saved FROM dblink('saver', $call$
  SELECT count(*) FROM public.replace_daily_assignment_slots(
    'a5510000-0000-4000-8000-000000000101', '{}'::date[],
    '[{"date":"2430-07-10","assignment_type_id":"a5510000-0000-4000-8000-000000000402","assignee_id":"a5510000-0000-4000-8000-000000000206"},{"date":"2430-07-11","assignment_type_id":"a5510000-0000-4000-8000-000000000402","assignee_id":"a5510000-0000-4000-8000-000000000206"}]'::jsonb)
$call$) AS result(saved integer)), 2, 'a save of two slots for a Group has not committed');
SELECT pg_temp.assignee_session('deleter');
SELECT dblink_send_query('deleter', $call$
  SELECT public.delete_group_with_reassignment(
    'a5510000-0000-4000-8000-000000000101', 'a5510000-0000-4000-8000-000000000206', 'a5510000-0000-4000-8000-000000000202')
$call$);
SELECT ok(pg_temp.assignee_waits('deleter', 'saver'),
  'deleting that Group waits for the save');
SELECT dblink_exec('saver', 'COMMIT');
SELECT is(pg_temp.assignee_outcome('deleter'), 'OK',
  'the Group deletion that waited completes');
SELECT dblink_exec('deleter', 'COMMIT');
SELECT is((SELECT held FROM dblink('fixture', $query$
  SELECT coalesce(string_agg(date::text || '=' || right(assignee_id, 3), ',' ORDER BY date), '')
  FROM public.daily_assignments WHERE organization_id='a5510000-0000-4000-8000-000000000101'
    AND assignee_id='a5510000-0000-4000-8000-000000000206'
$query$) AS result(held text)), '',
  'the Group deletion that waited removes both committed assignments');
SELECT dblink_exec('blocker', 'BEGIN');
SELECT * FROM dblink('blocker', $call$
  SELECT id::text FROM public.roster_swaps WHERE id='a5510000-0000-4000-8000-000000000801' FOR UPDATE
$call$) AS result(id text);
SELECT pg_temp.assignee_session('saver');
SELECT dblink_send_query('saver', $call$
  SELECT count(*) FROM public.replace_daily_assignment_slots(
    'a5510000-0000-4000-8000-000000000101', '{}'::date[],
    '[{"date":"2430-08-01","assignment_type_id":"a5510000-0000-4000-8000-000000000401","assignee_id":"a5510000-0000-4000-8000-000000000311"},{"date":"2430-08-02","assignment_type_id":"a5510000-0000-4000-8000-000000000401","assignee_id":""}]'::jsonb)
$call$);
SELECT ok(pg_temp.assignee_waits('saver', 'blocker'),
  'a save moving a Person off two days is held after the clear, before the reassignment');
SELECT dblink_exec('deleter', 'BEGIN');
SELECT dblink_send_query('deleter', $call$
  WITH removed AS (
    DELETE FROM public.personnel WHERE id='a5510000-0000-4000-8000-000000000313' RETURNING id
  ) SELECT count(*) FROM removed
$call$);
SELECT ok(pg_temp.assignee_waits('deleter', 'saver'),
  'deleting the Person who held both days waits for that save');
SELECT dblink_exec('blocker', 'ROLLBACK');
SELECT is(pg_temp.assignee_outcome('saver'), 'OK',
  'a save that only takes a Person off their days is not deadlocked by deleting them');
SELECT dblink_exec('saver', 'COMMIT');
SELECT is(pg_temp.assignee_outcome('deleter'), 'OK',
  'the deletion of the Person the save moved off completes');
SELECT dblink_exec('deleter', 'COMMIT');
SELECT is((SELECT held FROM dblink('fixture', $query$
  SELECT coalesce(string_agg(date::text || '=' || right(assignee_id, 3), ',' ORDER BY date), '')
  FROM public.daily_assignments WHERE organization_id='a5510000-0000-4000-8000-000000000101'
    AND date IN ('2430-08-01','2430-08-02')
$query$) AS result(held text)), '2430-08-01=311',
  'the save is committed as written and nothing names the deleted Person');
SELECT dblink_exec('blocker', 'BEGIN');
SELECT * FROM dblink('blocker', $call$
  SELECT id::text FROM public.rating_scheme_entries WHERE id='a5510000-0000-4000-8000-000000000702' FOR UPDATE
$call$) AS result(id text);
SELECT dblink_exec('deleter', 'BEGIN');
SELECT dblink_send_query('deleter', $call$
  WITH removed AS (
    DELETE FROM public.personnel WHERE id='a5510000-0000-4000-8000-000000000314' RETURNING id
  ) SELECT count(*) FROM removed
$call$);
SELECT ok(pg_temp.assignee_waits('deleter', 'blocker'),
  'the swapping Person deletion holds the Person');
SELECT pg_temp.assignee_session('saver');
SELECT dblink_send_query('saver', $call$
  SELECT public.swap_roster_days('a5510000-0000-4000-8000-000000000101', 'a5510000-0000-4000-8000-000000000401',
    '2430-09-01', 'a5510000-0000-4000-8000-000000000314', '2430-09-08', 'a5510000-0000-4000-8000-000000000311', (now() AT TIME ZONE 'UTC')::date)
$call$);
SELECT ok(pg_temp.assignee_waits('saver', 'deleter'),
  'a duty swap naming the Person waits for the deletion');
SELECT dblink_exec('blocker', 'ROLLBACK');
SELECT is(pg_temp.assignee_outcome('deleter'), 'OK',
  'the Person deletion is not deadlocked by the duty swap');
SELECT dblink_exec('deleter', 'COMMIT');
SELECT is(pg_temp.assignee_outcome('saver'), '23503 The assignee of a daily assignment must be a Person or Group of its Organization',
  'the duty swap is refused once the deletion commits');
SELECT dblink_exec('saver', 'ROLLBACK');
SELECT is((SELECT held FROM dblink('fixture', $query$
  SELECT coalesce(string_agg(date::text || '=' || right(assignee_id, 3), ',' ORDER BY date), '')
  FROM public.daily_assignments WHERE organization_id='a5510000-0000-4000-8000-000000000101'
    AND date IN ('2430-09-01','2430-09-08')
$query$) AS result(held text)), '2430-09-08=311',
  'the refused swap moves nothing');
SELECT dblink_exec('blocker', 'BEGIN');
SELECT * FROM dblink('blocker', $call$
  SELECT id::text FROM public.rating_scheme_entries WHERE id='a5510000-0000-4000-8000-000000000703' FOR UPDATE
$call$) AS result(id text);
SELECT dblink_exec('deleter', 'BEGIN');
SELECT dblink_send_query('deleter', $call$
  WITH removed AS (
    DELETE FROM public.personnel WHERE id='a5510000-0000-4000-8000-000000000315' RETURNING id
  ) SELECT count(*) FROM removed
$call$);
SELECT ok(pg_temp.assignee_waits('deleter', 'blocker'),
  'the deletion of a Person in a standing swap holds the Person');
SELECT pg_temp.assignee_session('saver');
SELECT dblink_send_query('saver', $call$
  SELECT public.undo_roster_swap('a5510000-0000-4000-8000-000000000101', 'a5510000-0000-4000-8000-000000000802', (now() AT TIME ZONE 'UTC')::date)
$call$);
SELECT ok(pg_temp.assignee_waits('saver', 'deleter'),
  'an undo that would give a day back to the Person waits for the deletion');
SELECT dblink_exec('blocker', 'ROLLBACK');
SELECT is(pg_temp.assignee_outcome('deleter'), 'OK',
  'the Person deletion is not deadlocked by the undo');
SELECT dblink_exec('deleter', 'COMMIT');
SELECT is(pg_temp.assignee_outcome('saver'), '23503 The assignee of a daily assignment must be a Person or Group of its Organization',
  'the undo is refused once the deletion commits');
SELECT dblink_exec('saver', 'ROLLBACK');
SELECT is((SELECT held FROM dblink('fixture', $query$
  SELECT coalesce(string_agg(date::text || '=' || right(assignee_id, 3), ',' ORDER BY date), '')
  FROM public.daily_assignments WHERE organization_id='a5510000-0000-4000-8000-000000000101'
    AND date IN ('2430-10-01','2430-10-08')
$query$) AS result(held text)), '2430-10-01=311',
  'the refused undo moves nothing');
SELECT dblink_exec('blocker', 'BEGIN');
SELECT * FROM dblink('blocker', $call$
  SELECT id::text FROM public.rating_scheme_entries WHERE id='a5510000-0000-4000-8000-000000000704' FOR UPDATE
$call$) AS result(id text);
SELECT dblink_exec('deleter', 'BEGIN');
SELECT dblink_send_query('deleter', $call$
  WITH removed AS (
    DELETE FROM public.personnel WHERE id='a5510000-0000-4000-8000-000000000316' RETURNING id
  ) SELECT count(*) FROM removed
$call$);
SELECT ok(pg_temp.assignee_waits('deleter', 'blocker'),
  'the rostered Person deletion holds the Person');
SELECT dblink_exec('saver', 'BEGIN');
SELECT dblink_exec('saver', 'SET LOCAL ROLE service_role');
SELECT dblink_send_query('saver', $call$
  SELECT count(*) FROM public.write_roster_assignment_slots('a5510000-0000-4000-8000-000000000001', 'a5510000-0000-4000-8000-000000000101',
    '[{"date":"2430-11-01","assignment_type_id":"a5510000-0000-4000-8000-000000000401","assignee_id":"a5510000-0000-4000-8000-000000000311","was":"a5510000-0000-4000-8000-000000000316","source":"roster"},{"date":"2430-11-02","assignment_type_id":"a5510000-0000-4000-8000-000000000401","assignee_id":"a5510000-0000-4000-8000-000000000316","was":null,"source":"roster"}]'::jsonb)
$call$);
SELECT ok(pg_temp.assignee_waits('saver', 'deleter'),
  'a roster write naming the Person waits for the deletion');
SELECT dblink_exec('blocker', 'ROLLBACK');
SELECT is(pg_temp.assignee_outcome('deleter'), 'OK',
  'the Person deletion is not deadlocked by the roster write');
SELECT dblink_exec('deleter', 'COMMIT');
SELECT is(pg_temp.assignee_outcome('saver'), '23503 The assignee of a daily assignment must be a Person or Group of its Organization',
  'the roster write is refused once the deletion commits');
SELECT dblink_exec('saver', 'ROLLBACK');
SELECT is((SELECT held FROM dblink('fixture', $query$
  SELECT coalesce(string_agg(date::text || '=' || right(assignee_id, 3), ',' ORDER BY date), '')
  FROM public.daily_assignments WHERE organization_id='a5510000-0000-4000-8000-000000000101'
    AND date IN ('2430-11-01','2430-11-02')
$query$) AS result(held text)), '',
  'the refused roster write leaves neither slot');

SELECT dblink_exec('fixture', $fixture$
  INSERT INTO public.personnel(id,organization_id,group_id,rank,first_name,last_name,mos,slug) VALUES
    ('a5510000-0000-4000-8000-000000000317','a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000202','SGT','Race','Person 317','68W','assignee-race-317'),
    ('a5510000-0000-4000-8000-000000000318','a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000202','SGT','Race','Person 318','68W','assignee-race-318');
  INSERT INTO public.rating_scheme_entries(
    id,organization_id,rated_person_id,eval_type,reviewer_person_id,rating_period_start,rating_period_end) VALUES
    ('a5510000-0000-4000-8000-000000000705','a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000311','NCOER','a5510000-0000-4000-8000-000000000317','2430-01-01','2430-12-31'),
    ('a5510000-0000-4000-8000-000000000706','a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000311','NCOER','a5510000-0000-4000-8000-000000000318','2430-01-01','2430-12-31');
  INSERT INTO public.assignment_types(id,organization_id,name,short_name,assign_to)
    VALUES ('a5510000-0000-4000-8000-000000000403','a5510000-0000-4000-8000-000000000101','Rostered','RO','personnel');
  SELECT set_config('trooptotask.roster_close','on',true), set_config('calendar.roster_write','on',true);
  INSERT INTO public.roster_starting_numbers(organization_id,form_id,personnel_id,track,count,origin)
    SELECT 'a5510000-0000-4000-8000-000000000101', form.id, 'a5510000-0000-4000-8000-000000000317', 'all', 1, 'typed'
    FROM public.roster_forms AS form WHERE form.assignment_type_id='a5510000-0000-4000-8000-000000000403';
  INSERT INTO public.daily_assignments(organization_id,assignment_type_id,date,assignee_id,source)
    VALUES ('a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000403','2430-12-01','a5510000-0000-4000-8000-000000000317','roster');
$fixture$);
SELECT dblink_exec('blocker', 'BEGIN');
SELECT * FROM dblink('blocker', $call$
  SELECT id::text FROM public.rating_scheme_entries WHERE id='a5510000-0000-4000-8000-000000000705' FOR UPDATE
$call$) AS result(id text);
SELECT dblink_exec('deleter', 'BEGIN');
SELECT dblink_send_query('deleter', $call$
  WITH removed AS (
    DELETE FROM public.personnel WHERE id='a5510000-0000-4000-8000-000000000317' RETURNING id
  ) SELECT count(*) FROM removed
$call$);
SELECT ok(pg_temp.assignee_waits('deleter', 'blocker'),
  'deleting a Person with a starting number holds the Person');
SELECT dblink_exec('saver', 'BEGIN');
SELECT dblink_exec('saver', 'SET LOCAL ROLE service_role');
SELECT dblink_send_query('saver', $call$
  SELECT count(*) FROM public.set_roster_starting_numbers('a5510000-0000-4000-8000-000000000001', 'a5510000-0000-4000-8000-000000000101', 'a5510000-0000-4000-8000-000000000403',
    (SELECT id FROM public.roster_forms WHERE assignment_type_id='a5510000-0000-4000-8000-000000000403'), (now() AT TIME ZONE 'UTC')::date,
    '[{"personnel_id":"a5510000-0000-4000-8000-000000000311","track":"all","count":0}]'::jsonb,
    '[{"date":"2430-12-01","assignee_id":"a5510000-0000-4000-8000-000000000311","was":"a5510000-0000-4000-8000-000000000317"}]'::jsonb)
$call$);
SELECT ok(pg_temp.assignee_waits('saver', 'deleter'),
  'a starting-number save that repicks their day waits for the deletion');
SELECT dblink_exec('blocker', 'ROLLBACK');
SELECT is(pg_temp.assignee_outcome('deleter'), 'OK',
  'the deletion is not deadlocked by dropping their starting number');
SELECT dblink_exec('deleter', 'COMMIT');
SELECT is(pg_temp.assignee_outcome('saver'), 'P0001 Assignment slot unavailable',
  'the save is refused as a changed roster once their day is gone');
SELECT dblink_exec('saver', 'ROLLBACK');
SELECT dblink_exec('blocker', 'BEGIN');
SELECT * FROM dblink('blocker', $call$
  SELECT id::text FROM public.rating_scheme_entries WHERE id='a5510000-0000-4000-8000-000000000706' FOR UPDATE
$call$) AS result(id text);
SELECT dblink_exec('deleter', 'BEGIN');
SELECT dblink_send_query('deleter', $call$
  WITH removed AS (
    DELETE FROM public.personnel WHERE id='a5510000-0000-4000-8000-000000000318' RETURNING id
  ) SELECT count(*) FROM removed
$call$);
SELECT ok(pg_temp.assignee_waits('deleter', 'blocker'),
  'deleting a Person who is about to get a starting number holds the Person');
SELECT dblink_exec('saver', 'BEGIN');
SELECT dblink_exec('saver', 'SET LOCAL ROLE service_role');
SELECT dblink_send_query('saver', $call$
  SELECT count(*) FROM public.set_roster_starting_numbers('a5510000-0000-4000-8000-000000000001', 'a5510000-0000-4000-8000-000000000101', 'a5510000-0000-4000-8000-000000000403',
    (SELECT id FROM public.roster_forms WHERE assignment_type_id='a5510000-0000-4000-8000-000000000403'), (now() AT TIME ZONE 'UTC')::date,
    '[{"personnel_id":"a5510000-0000-4000-8000-000000000318","track":"all","count":2}]'::jsonb,
    '[]'::jsonb)
$call$);
SELECT ok(pg_temp.assignee_waits('saver', 'deleter'),
  'saving a starting number for them waits for the deletion');
SELECT dblink_exec('blocker', 'ROLLBACK');
SELECT is(pg_temp.assignee_outcome('deleter'), 'OK',
  'the deletion of the Person named in the numbers completes');
SELECT dblink_exec('deleter', 'COMMIT');
SELECT is(pg_temp.assignee_outcome('saver'), '23503 The assignee of a daily assignment must be a Person or Group of its Organization',
  'the starting-number save is refused as a removed Person');
SELECT dblink_exec('saver', 'ROLLBACK');

SELECT dblink_exec('fixture', $fixture$
  INSERT INTO public.personnel(id,organization_id,group_id,rank,first_name,last_name,mos,slug) VALUES
    ('a5510000-0000-4000-8000-000000000319','a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000202','SGT','Race','Person 319','68W','assignee-race-319'),
    ('a5510000-0000-4000-8000-000000000320','a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000202','SGT','Race','Person 320','68W','assignee-race-320');
  INSERT INTO public.daily_assignments(id,organization_id,assignment_type_id,date,assignee_id) VALUES
    ('a5510000-0000-4000-8000-000000000509','a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000401',(now() AT TIME ZONE 'UTC')::date + 30,'a5510000-0000-4000-8000-000000000319'),
    ('a5510000-0000-4000-8000-000000000510','a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000401',(now() AT TIME ZONE 'UTC')::date + 37,'a5510000-0000-4000-8000-000000000320');
$fixture$);
SELECT dblink_exec('blocker', 'BEGIN');
SELECT * FROM dblink('blocker', $call$
  SELECT pg_advisory_xact_lock(hashtext(organization_id::text), hashtext(date::text))::text
  FROM public.daily_assignments WHERE id='a5510000-0000-4000-8000-000000000509'
$call$) AS result(locked text);
SELECT pg_temp.assignee_session('saver');
SELECT dblink_send_query('saver', $call$
  SELECT public.swap_roster_days('a5510000-0000-4000-8000-000000000101', 'a5510000-0000-4000-8000-000000000401',
    (SELECT date FROM public.daily_assignments WHERE id='a5510000-0000-4000-8000-000000000509'), 'a5510000-0000-4000-8000-000000000319',
    (SELECT date FROM public.daily_assignments WHERE id='a5510000-0000-4000-8000-000000000510'), 'a5510000-0000-4000-8000-000000000320',
    (now() AT TIME ZONE 'UTC')::date)
$call$);
SELECT ok(pg_temp.assignee_waits('saver', 'blocker'),
  'a duty swap is held between its assignment type and its days');
SELECT dblink_exec('deleter', 'BEGIN');
SELECT dblink_send_query('deleter', $call$
  WITH removed AS (
    DELETE FROM public.organizations WHERE id='a5510000-0000-4000-8000-000000000101' RETURNING id
  ) SELECT count(*) FROM removed
$call$);
SELECT ok(pg_temp.assignee_waits('deleter', 'saver'),
  'deleting the Organization waits for that duty swap');
SELECT dblink_exec('blocker', 'ROLLBACK');
SELECT is(pg_temp.assignee_outcome('saver'), 'OK',
  'the duty swap is not deadlocked by the Organization deletion');
SELECT dblink_exec('saver', 'COMMIT');
SELECT is(pg_temp.assignee_outcome('deleter'), 'OK',
  'the Organization deletion that waited for the swap completes');
SELECT dblink_exec('deleter', 'ROLLBACK');

SELECT dblink_exec('blocker', 'BEGIN');
SELECT * FROM dblink('blocker', $call$
  SELECT id::text FROM public.roster_forms
  WHERE assignment_type_id='a5510000-0000-4000-8000-000000000403' AND ends_on IS NULL FOR UPDATE
$call$) AS result(id text);
SELECT dblink_exec('saver', 'BEGIN');
SELECT dblink_exec('saver', 'SET LOCAL ROLE service_role');
SELECT dblink_send_query('saver', $call$
  SELECT count(*) FROM public.set_roster_starting_numbers('a5510000-0000-4000-8000-000000000001', 'a5510000-0000-4000-8000-000000000101', 'a5510000-0000-4000-8000-000000000403',
    (SELECT id FROM public.roster_forms WHERE assignment_type_id='a5510000-0000-4000-8000-000000000403' AND ends_on IS NULL), (now() AT TIME ZONE 'UTC')::date,
    '[{"personnel_id":"a5510000-0000-4000-8000-000000000311","track":"all","count":0}]'::jsonb,
    '[]'::jsonb)
$call$);
SELECT ok(pg_temp.assignee_waits('saver', 'blocker'),
  'a starting-number save is held between its assignment type and its roster form');
SELECT dblink_exec('deleter', 'BEGIN');
SELECT dblink_send_query('deleter', $call$
  WITH removed AS (
    DELETE FROM public.organizations WHERE id='a5510000-0000-4000-8000-000000000101' RETURNING id
  ) SELECT count(*) FROM removed
$call$);
SELECT ok(pg_temp.assignee_waits('deleter', 'saver'),
  'deleting the Organization waits for that starting-number save');
SELECT dblink_exec('blocker', 'ROLLBACK');
SELECT is(pg_temp.assignee_outcome('saver'), 'OK',
  'the starting-number save is not deadlocked by the Organization deletion');
SELECT dblink_exec('saver', 'COMMIT');
SELECT is(pg_temp.assignee_outcome('deleter'), 'OK',
  'the Organization deletion that waited for the numbers completes');
SELECT dblink_exec('deleter', 'ROLLBACK');

SELECT dblink_exec('fixture', $fixture$
  INSERT INTO public.groups(id,organization_id,name) VALUES
    ('a5510000-0000-4000-8000-000000000210','a5510000-0000-4000-8000-000000000101','Snapshot Group');
  INSERT INTO public.personnel(id,organization_id,group_id,rank,first_name,last_name,mos,slug) VALUES
    ('a5510000-0000-4000-8000-000000000321','a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000202','SGT','Race','Person 321','68W','assignee-race-321'),
    ('a5510000-0000-4000-8000-000000000322','a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000202','SGT','Race','Person 322','68W','assignee-race-322');
$fixture$);
SELECT dblink_exec('deleter', 'BEGIN ISOLATION LEVEL REPEATABLE READ');
SELECT * FROM dblink('deleter', 'SELECT count(*)::integer FROM public.daily_assignments') AS result(seen integer);
SELECT dblink_exec('fixture', $fixture$
  INSERT INTO public.daily_assignments(organization_id,assignment_type_id,date,assignee_id) VALUES
    ('a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000401',(now() AT TIME ZONE 'UTC')::date + 40,'a5510000-0000-4000-8000-000000000321'),
    ('a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000402',(now() AT TIME ZONE 'UTC')::date + 40,'a5510000-0000-4000-8000-000000000210');
$fixture$);
SELECT dblink_send_query('deleter', $call$
  WITH removed AS (
    DELETE FROM public.personnel WHERE id='a5510000-0000-4000-8000-000000000321' RETURNING id
  ) SELECT count(*) FROM removed
$call$);
SELECT is(pg_temp.assignee_outcome('deleter'), '25001 Deleting Personnel or Groups requires READ COMMITTED',
  'a repeatable-read Person deletion is refused, because it cannot see a later assignment');
SELECT dblink_exec('deleter', 'COMMIT');
SELECT dblink_exec('deleter', 'BEGIN ISOLATION LEVEL REPEATABLE READ');
SELECT dblink_send_query('deleter', $call$
  WITH removed AS (
    DELETE FROM public.groups WHERE id='a5510000-0000-4000-8000-000000000210' RETURNING id
  ) SELECT count(*) FROM removed
$call$);
SELECT is(pg_temp.assignee_outcome('deleter'), '25001 Deleting Personnel or Groups requires READ COMMITTED',
  'a repeatable-read Group deletion is refused');
SELECT dblink_exec('deleter', 'COMMIT');
SELECT is((SELECT kept FROM dblink('fixture', $query$
  SELECT (SELECT count(*) FROM public.personnel WHERE id='a5510000-0000-4000-8000-000000000321')::text || ','
    || (SELECT count(*) FROM public.groups WHERE id='a5510000-0000-4000-8000-000000000210')::text || ','
    || (SELECT count(*) FROM public.daily_assignments WHERE assignee_id IN
      ('a5510000-0000-4000-8000-000000000321','a5510000-0000-4000-8000-000000000210'))::text
$query$) AS result(kept text)), '1,1,2',
  'the refused deletions leave the assignees and their assignments');

SELECT pg_temp.assignee_session('saver');
SELECT dblink_send_query('saver', $call$
  SELECT count(*) FROM public.replace_daily_assignment_slots(
    'a5510000-0000-4000-8000-000000000101', '{}'::date[],
    '[{"date":"2430-06-04","assignment_type_id":"a5510000-0000-4000-8000-000000000402","assignee_id":"a5510000-0000-4000-8000-000000000201"}]'::jsonb)
$call$);
SELECT is(pg_temp.assignee_outcome('saver'), '42501 Calendar assignment operation is not allowed',
  'a save naming a Group whose deletion had already committed is refused as not allowed');
SELECT dblink_exec('saver', 'ROLLBACK');
SELECT dblink_exec('saver', 'BEGIN');
SELECT dblink_exec('saver', 'SET LOCAL ROLE service_role');
SELECT dblink_send_query('saver', $call$
  SELECT count(*) FROM public.set_roster_starting_numbers('a5510000-0000-4000-8000-000000000001', 'a5510000-0000-4000-8000-000000000101', 'a5510000-0000-4000-8000-000000000403',
    (SELECT id FROM public.roster_forms WHERE assignment_type_id='a5510000-0000-4000-8000-000000000403'), (now() AT TIME ZONE 'UTC')::date,
    '[{"personnel_id":"a5510000-0000-4000-8000-000000000318","track":"all","count":2}]'::jsonb,
    '[]'::jsonb)
$call$);
SELECT is(pg_temp.assignee_outcome('saver'), 'P0002 Person not found',
  'a starting number for a Person whose deletion had already committed finds no Person');
SELECT dblink_exec('saver', 'ROLLBACK');
SELECT dblink_exec('saver', 'BEGIN');
SELECT dblink_exec('saver', 'SET LOCAL ROLE service_role');
SELECT dblink_send_query('saver', $call$
  SELECT count(*) FROM public.set_roster_starting_numbers('a5510000-0000-4000-8000-000000000001', 'a5510000-0000-4000-8000-000000000101', 'a5510000-0000-4000-8000-000000000403',
    (SELECT id FROM public.roster_forms WHERE assignment_type_id='a5510000-0000-4000-8000-000000000403'), (now() AT TIME ZONE 'UTC')::date,
    '[]'::jsonb,
    '[{"date":"2430-12-01","assignee_id":"a5510000-0000-4000-8000-000000000318","was":"a5510000-0000-4000-8000-000000000311"}]'::jsonb)
$call$);
SELECT is(pg_temp.assignee_outcome('saver'), '42501 Calendar assignment operation is not allowed',
  'a starting-number repick naming a Person whose deletion had already committed is refused as not allowed');
SELECT dblink_exec('saver', 'ROLLBACK');

SELECT dblink_exec('deleter', 'BEGIN ISOLATION LEVEL REPEATABLE READ');
SELECT dblink_send_query('deleter', $call$
  WITH removed AS (
    DELETE FROM public.personnel WHERE id='a5510000-0000-4000-8000-000000000399' RETURNING id
  ) SELECT count(*) FROM removed
$call$);
SELECT is(pg_temp.assignee_outcome('deleter'), 'OK',
  'a repeatable-read deletion that matches no Person is accepted');
SELECT dblink_exec('deleter', 'COMMIT');
SELECT dblink_exec('deleter', 'BEGIN ISOLATION LEVEL REPEATABLE READ');
SELECT dblink_send_query('deleter', $call$
  WITH removed AS (
    DELETE FROM public.groups WHERE id='a5510000-0000-4000-8000-000000000399' RETURNING id
  ) SELECT count(*) FROM removed
$call$);
SELECT is(pg_temp.assignee_outcome('deleter'), 'OK',
  'a repeatable-read deletion that matches no Group is accepted');
SELECT dblink_exec('deleter', 'COMMIT');
SELECT dblink_exec('deleter', 'BEGIN ISOLATION LEVEL READ UNCOMMITTED');
SELECT dblink_send_query('deleter', $call$
  WITH removed AS (
    DELETE FROM public.personnel WHERE id='a5510000-0000-4000-8000-000000000321' RETURNING id
  ) SELECT count(*) FROM removed
$call$);
SELECT is(pg_temp.assignee_outcome('deleter'), 'OK',
  'a read-uncommitted Person deletion is accepted, because Postgres runs it as read committed');
SELECT dblink_exec('deleter', 'COMMIT');
SELECT dblink_exec('deleter', 'BEGIN ISOLATION LEVEL READ UNCOMMITTED');
SELECT dblink_send_query('deleter', $call$
  WITH removed AS (
    DELETE FROM public.groups WHERE id='a5510000-0000-4000-8000-000000000210' RETURNING id
  ) SELECT count(*) FROM removed
$call$);
SELECT is(pg_temp.assignee_outcome('deleter'), 'OK',
  'a read-uncommitted Group deletion is accepted, because Postgres runs it as read committed');
SELECT dblink_exec('deleter', 'COMMIT');
SELECT is((SELECT remaining FROM dblink('fixture', $query$
  SELECT count(*)::integer FROM public.daily_assignments WHERE assignee_id IN ('a5510000-0000-4000-8000-000000000321','a5510000-0000-4000-8000-000000000210')
$query$) AS result(remaining integer)), 0,
  'the read-uncommitted deletions take their assignments with them');

SELECT dblink_exec('saver', 'BEGIN ISOLATION LEVEL REPEATABLE READ');
SELECT dblink_exec('saver', 'SET LOCAL ROLE authenticated');
SELECT dblink_exec('saver', $$SET LOCAL request.jwt.claim.sub='a5510000-0000-4000-8000-000000000001'$$);
SELECT * FROM dblink('saver', 'SELECT count(*)::integer FROM public.personnel') AS result(seen integer);
SELECT dblink_exec('fixture', $$DELETE FROM public.personnel WHERE id='a5510000-0000-4000-8000-000000000322'$$);
SELECT dblink_send_query('saver', $call$
  WITH saved AS (
    INSERT INTO public.daily_assignments(organization_id,assignment_type_id,date,assignee_id) VALUES
      ('a5510000-0000-4000-8000-000000000101','a5510000-0000-4000-8000-000000000401',(now() AT TIME ZONE 'UTC')::date + 41,'a5510000-0000-4000-8000-000000000322')
    RETURNING id
  ) SELECT count(*) FROM saved
$call$);
SELECT is(pg_temp.assignee_outcome('saver'), '40001 could not serialize access due to concurrent update',
  'a repeatable-read save naming a Person deleted after its snapshot is refused by the assignee lock');
SELECT dblink_exec('saver', 'COMMIT');

SELECT dblink_exec('fixture', $cleanup$
  DELETE FROM public.organizations WHERE id='a5510000-0000-4000-8000-000000000101';
  DELETE FROM auth.users WHERE id='a5510000-0000-4000-8000-000000000001';
$cleanup$);
SELECT dblink_disconnect(name) FROM (VALUES ('saver'), ('deleter'), ('fixture'), ('blocker')) connections(name);
SELECT * FROM finish();
ROLLBACK;
