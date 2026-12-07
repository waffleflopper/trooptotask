BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS dblink WITH SCHEMA extensions;
SELECT no_plan();

SELECT dblink_connect(name, 'hostaddr=' || host(inet_server_addr()) || ' port=' || current_setting('port') ||
  ' user=postgres password=postgres dbname=' || current_database() || ' application_name=t3_close_' || name)
FROM (VALUES ('fixture'), ('closer'), ('editor'), ('reconciler')) connections(name);
SELECT dblink_exec(name, $$SET statement_timeout='10s'$$)
FROM (VALUES ('closer'), ('editor'), ('reconciler')) connections(name);

SELECT dblink_exec('fixture', $cleanup$
  DELETE FROM public.organizations WHERE id='b7e90000-0000-4000-8000-000000000101';
  DELETE FROM auth.users WHERE id='b7e90000-0000-4000-8000-000000000001';
$cleanup$);
SELECT dblink_exec('fixture', $fixture$
  INSERT INTO auth.users(id,email) VALUES
    ('b7e90000-0000-4000-8000-000000000001','close-race-owner@example.test');
  INSERT INTO public.organizations(id,name,created_by) VALUES
    ('b7e90000-0000-4000-8000-000000000101','Close Race','b7e90000-0000-4000-8000-000000000001');
  INSERT INTO public.organization_memberships(
    organization_id,user_id,role,member_preset,capability_overrides,access_scope_kind,access_scope_group_ids
  ) VALUES
    ('b7e90000-0000-4000-8000-000000000101','b7e90000-0000-4000-8000-000000000001','owner','editor','{}',
     'organization',ARRAY[]::uuid[]);
  INSERT INTO public.personnel(id,organization_id,rank,first_name,last_name,slug)
  SELECT ('b7e90000-0000-4000-8000-' || lpad((300 + n)::text, 12, '0'))::uuid,
    'b7e90000-0000-4000-8000-000000000101'::uuid, 'SPC', 'Close', 'Race ' || n, 'close-race-' || n
  FROM generate_series(1, 6) AS n;
  INSERT INTO public.onboarding_templates(id,organization_id,name) VALUES
    ('b7e90000-0000-4000-8000-000000000401','b7e90000-0000-4000-8000-000000000101','Close Race Template');
  INSERT INTO public.onboarding_template_steps(id,organization_id,template_id,name,step_type,sort_order) VALUES
    ('b7e90000-0000-4000-8000-000000000501','b7e90000-0000-4000-8000-000000000101',
     'b7e90000-0000-4000-8000-000000000401','Orientation','checkbox',0);
  INSERT INTO public.personnel_onboardings(id,organization_id,personnel_id,template_id,started_at,status)
  SELECT ('b7e90000-0000-4000-8000-' || lpad((700 + n)::text, 12, '0'))::uuid,
    'b7e90000-0000-4000-8000-000000000101'::uuid,
    ('b7e90000-0000-4000-8000-' || lpad((300 + n)::text, 12, '0'))::uuid,
    'b7e90000-0000-4000-8000-000000000401'::uuid, '2029-01-01', 'in_progress'
  FROM generate_series(1, 6) AS n;
  INSERT INTO public.onboarding_step_progress(id,organization_id,onboarding_id,step_name,step_type,sort_order,completed,active)
  SELECT ('b7e90000-0000-4000-8000-' || lpad((800 + n * 10 + step)::text, 12, '0'))::uuid,
    'b7e90000-0000-4000-8000-000000000101'::uuid,
    ('b7e90000-0000-4000-8000-' || lpad((700 + n)::text, 12, '0'))::uuid,
    'Step ' || step, 'checkbox', step, false, true
  FROM generate_series(1, 6) AS n, generate_series(1, 2) AS step;
$fixture$);

CREATE FUNCTION pg_temp.close_waits(waiter text, blocker text) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE deadline timestamptz := clock_timestamp() + interval '5 seconds';
BEGIN
  LOOP
    PERFORM pg_stat_clear_snapshot();
    IF EXISTS (
      SELECT 1 FROM pg_stat_activity AS w JOIN pg_stat_activity AS b ON b.pid = ANY(pg_blocking_pids(w.pid))
      WHERE w.application_name = 't3_close_' || waiter AND b.application_name = 't3_close_' || blocker
        AND w.wait_event_type = 'Lock'
    ) THEN RETURN true; END IF;
    IF clock_timestamp() >= deadline THEN RETURN false; END IF;
    PERFORM pg_sleep(0.01);
  END LOOP;
END $$;

CREATE FUNCTION pg_temp.close_begin(connection_name text) RETURNS void LANGUAGE plpgsql AS $fn$
BEGIN
  PERFORM dblink_exec(connection_name, 'BEGIN');
  PERFORM dblink_exec(connection_name, 'SET LOCAL ROLE authenticated');
  PERFORM dblink_exec(connection_name,
    $$SET LOCAL request.jwt.claim.sub='b7e90000-0000-4000-8000-000000000001'$$);
END $fn$;

CREATE FUNCTION pg_temp.close_sql(packet_number integer, new_status text) RETURNS text LANGUAGE sql AS $$
  SELECT format($call$
    WITH changed AS (
      UPDATE public.personnel_onboardings SET status = %L
      WHERE id = %L RETURNING id
    ) SELECT count(*)::integer FROM changed
  $call$, new_status, 'b7e90000-0000-4000-8000-' || lpad((700 + packet_number)::text, 12, '0'));
$$;

CREATE FUNCTION pg_temp.tick_sql(packet_number integer) RETURNS text LANGUAGE sql AS $$
  SELECT format($call$
    WITH changed AS (
      UPDATE public.onboarding_step_progress SET completed = true WHERE id = %L RETURNING id
    ) SELECT count(*)::integer FROM changed
  $call$, 'b7e90000-0000-4000-8000-' || lpad((800 + packet_number * 10 + 1)::text, 12, '0'));
$$;

CREATE FUNCTION pg_temp.reconcile_sql(packet_number integer) RETURNS text LANGUAGE sql AS $$
  SELECT format('SELECT count(*)::integer FROM public.reconcile_onboarding_packet(%L,%L)',
    'b7e90000-0000-4000-8000-000000000101',
    'b7e90000-0000-4000-8000-' || lpad((700 + packet_number)::text, 12, '0'));
$$;

SELECT pg_temp.close_begin('closer');
SELECT is((SELECT closed FROM dblink('closer', pg_temp.close_sql(1, 'cancelled')) AS result(closed integer)), 1,
  'a member cancels an onboarding and has not committed');
SELECT pg_temp.close_begin('editor');
SELECT dblink_send_query('editor', pg_temp.tick_sql(1));
SELECT ok(pg_temp.close_waits('editor', 'closer'),
  'a checkbox tick sent while the cancellation is open waits for it');
SELECT dblink_exec('closer', 'COMMIT');
SELECT * FROM dblink_get_result('editor', false) AS result(ticked integer);
SELECT ok(dblink_error_message('editor') LIKE '%This onboarding is cancelled, so its step progress can no longer change%',
  'once the cancellation commits the tick is refused');
SELECT * FROM dblink_get_result('editor', false) AS result(ticked integer);
SELECT dblink_exec('editor', 'ROLLBACK');
SELECT results_eq($$ SELECT status, completed FROM dblink('fixture', $query$
    SELECT po.status, p.completed FROM public.personnel_onboardings po
    JOIN public.onboarding_step_progress p ON p.onboarding_id = po.id
    WHERE po.id = 'b7e90000-0000-4000-8000-000000000701' AND p.id = 'b7e90000-0000-4000-8000-000000000811'
  $query$) AS result(status text, completed boolean) $$,
  $$ VALUES ('cancelled'::text, false) $$,
  'the onboarding is cancelled and the step keeps the progress it closed with');

SELECT pg_temp.close_begin('editor');
SELECT is((SELECT ticked FROM dblink('editor', pg_temp.tick_sql(2)) AS result(ticked integer)), 1,
  'a checkbox tick has not committed');
SELECT pg_temp.close_begin('closer');
SELECT dblink_send_query('closer', pg_temp.close_sql(2, 'cancelled'));
SELECT ok(pg_temp.close_waits('closer', 'editor'),
  'a cancellation sent while the tick is open waits for it');
SELECT dblink_exec('editor', 'COMMIT');
SELECT is((SELECT closed FROM dblink_get_result('closer') AS result(closed integer)), 1,
  'the cancellation completes once the tick commits');
SELECT * FROM dblink_get_result('closer') AS result(closed integer);
SELECT dblink_exec('closer', 'COMMIT');
SELECT results_eq($$ SELECT status, completed FROM dblink('fixture', $query$
    SELECT po.status, p.completed FROM public.personnel_onboardings po
    JOIN public.onboarding_step_progress p ON p.onboarding_id = po.id
    WHERE po.id = 'b7e90000-0000-4000-8000-000000000702' AND p.id = 'b7e90000-0000-4000-8000-000000000821'
  $query$) AS result(status text, completed boolean) $$,
  $$ VALUES ('cancelled'::text, true) $$,
  'the tick that was sent first is kept on the cancelled onboarding');

SELECT pg_temp.close_begin('closer');
SELECT is((SELECT closed FROM dblink('closer', pg_temp.close_sql(3, 'completed')) AS result(closed integer)), 1,
  'a member completes an onboarding and has not committed');
SELECT pg_temp.close_begin('reconciler');
SELECT dblink_send_query('reconciler', pg_temp.reconcile_sql(3));
SELECT ok(pg_temp.close_waits('reconciler', 'closer'),
  'a reconciliation of the onboarding waits for the completion');
SELECT dblink_exec('closer', 'COMMIT');
SELECT * FROM dblink_get_result('reconciler', false) AS result(steps integer);
SELECT ok(dblink_error_message('reconciler') LIKE '%Only in-progress onboardings can be reconciled%',
  'the reconciliation is refused once the completion commits');
SELECT * FROM dblink_get_result('reconciler', false) AS result(steps integer);
SELECT dblink_exec('reconciler', 'ROLLBACK');

SELECT pg_temp.close_begin('reconciler');
SELECT is((SELECT steps FROM dblink('reconciler', pg_temp.reconcile_sql(4)) AS result(steps integer)), 1,
  'a reconciliation holds the onboarding and its progress and has not committed');
SELECT pg_temp.close_begin('closer');
SELECT dblink_send_query('closer', pg_temp.close_sql(4, 'cancelled'));
SELECT ok(pg_temp.close_waits('closer', 'reconciler'),
  'a cancellation sent during a reconciliation waits for it without a deadlock');
SELECT dblink_exec('reconciler', 'COMMIT');
SELECT is((SELECT closed FROM dblink_get_result('closer') AS result(closed integer)), 1,
  'the cancellation completes once the reconciliation commits');
SELECT * FROM dblink_get_result('closer') AS result(closed integer);
SELECT dblink_exec('closer', 'COMMIT');
SELECT is((SELECT status FROM dblink('fixture', $query$
    SELECT status FROM public.personnel_onboardings WHERE id = 'b7e90000-0000-4000-8000-000000000704'
  $query$) AS result(status text)), 'cancelled', 'the reconciled onboarding is cancelled');

SELECT dblink_exec('editor', 'BEGIN ISOLATION LEVEL REPEATABLE READ');
SELECT dblink_exec('editor', 'SET LOCAL ROLE authenticated');
SELECT dblink_exec('editor', $$SET LOCAL request.jwt.claim.sub='b7e90000-0000-4000-8000-000000000001'$$);
SELECT * FROM dblink('editor', 'SELECT count(*)::integer FROM public.personnel_onboardings') AS result(seen integer);
SELECT pg_temp.close_begin('closer');
SELECT * FROM dblink('closer', pg_temp.close_sql(5, 'cancelled')) AS result(closed integer);
SELECT dblink_exec('closer', 'COMMIT');
SELECT dblink_send_query('editor', pg_temp.tick_sql(5));
SELECT * FROM dblink_get_result('editor', false) AS result(ticked integer);
SELECT ok(dblink_error_message('editor') LIKE '%Onboarding progress changes require READ COMMITTED%',
  'a repeatable-read tick is refused, because it cannot see a later cancellation');
SELECT * FROM dblink_get_result('editor', false) AS result(ticked integer);
SELECT dblink_exec('editor', 'COMMIT');
SELECT results_eq($$ SELECT status, completed FROM dblink('fixture', $query$
    SELECT po.status, p.completed FROM public.personnel_onboardings po
    JOIN public.onboarding_step_progress p ON p.onboarding_id = po.id
    WHERE po.id = 'b7e90000-0000-4000-8000-000000000705' AND p.id = 'b7e90000-0000-4000-8000-000000000851'
  $query$) AS result(status text, completed boolean) $$,
  $$ VALUES ('cancelled'::text, false) $$,
  'the cancelled onboarding keeps the progress it closed with');

SELECT dblink_exec('editor', 'BEGIN ISOLATION LEVEL REPEATABLE READ');
SELECT dblink_exec('editor', 'SET LOCAL ROLE authenticated');
SELECT dblink_exec('editor', $$SET LOCAL request.jwt.claim.sub='b7e90000-0000-4000-8000-000000000001'$$);
SELECT dblink_send_query('editor', pg_temp.tick_sql(6));
SELECT * FROM dblink_get_result('editor', false) AS result(ticked integer);
SELECT ok(dblink_error_message('editor') LIKE '%Onboarding progress changes require READ COMMITTED%',
  'a repeatable-read tick is refused on an open onboarding too');
SELECT * FROM dblink_get_result('editor', false) AS result(ticked integer);
SELECT dblink_exec('editor', 'COMMIT');
SELECT results_eq($$ SELECT status, completed FROM dblink('fixture', $query$
    SELECT po.status, p.completed FROM public.personnel_onboardings po
    JOIN public.onboarding_step_progress p ON p.onboarding_id = po.id
    WHERE po.id = 'b7e90000-0000-4000-8000-000000000706' AND p.id = 'b7e90000-0000-4000-8000-000000000861'
  $query$) AS result(status text, completed boolean) $$,
  $$ VALUES ('in_progress'::text, false) $$,
  'the open onboarding is unchanged after the refused tick');
SELECT dblink_exec('editor', 'BEGIN ISOLATION LEVEL READ UNCOMMITTED');
SELECT dblink_exec('editor', 'SET LOCAL ROLE authenticated');
SELECT dblink_exec('editor', $$SET LOCAL request.jwt.claim.sub='b7e90000-0000-4000-8000-000000000001'$$);
SELECT dblink_send_query('editor', pg_temp.tick_sql(6));
SELECT * FROM dblink_get_result('editor', false) AS result(ticked integer);
SELECT is(dblink_error_message('editor'), 'OK',
  'a read-uncommitted tick is accepted, because Postgres runs it as read committed');
SELECT * FROM dblink_get_result('editor', false) AS result(ticked integer);
SELECT dblink_exec('editor', 'COMMIT');
SELECT results_eq($$ SELECT status, completed FROM dblink('fixture', $query$
    SELECT po.status, p.completed FROM public.personnel_onboardings po
    JOIN public.onboarding_step_progress p ON p.onboarding_id = po.id
    WHERE po.id = 'b7e90000-0000-4000-8000-000000000706' AND p.id = 'b7e90000-0000-4000-8000-000000000861'
  $query$) AS result(status text, completed boolean) $$,
  $$ VALUES ('in_progress'::text, true) $$,
  'the read-uncommitted tick is saved');
SELECT dblink_exec('editor', 'BEGIN ISOLATION LEVEL READ UNCOMMITTED');
SELECT dblink_exec('editor', 'SET LOCAL ROLE authenticated');
SELECT dblink_exec('editor', $$SET LOCAL request.jwt.claim.sub='b7e90000-0000-4000-8000-000000000001'$$);
SELECT dblink_send_query('editor', pg_temp.tick_sql(5));
SELECT * FROM dblink_get_result('editor', false) AS result(ticked integer);
SELECT ok(dblink_error_message('editor') LIKE '%This onboarding is cancelled, so its step progress can no longer change%',
  'a read-uncommitted tick on a closed onboarding is still refused');
SELECT * FROM dblink_get_result('editor', false) AS result(ticked integer);
SELECT dblink_exec('editor', 'COMMIT');

SELECT dblink_exec('fixture', $cleanup$
  DELETE FROM public.organizations WHERE id='b7e90000-0000-4000-8000-000000000101';
  DELETE FROM auth.users WHERE id='b7e90000-0000-4000-8000-000000000001';
$cleanup$);
SELECT dblink_disconnect(name) FROM (VALUES ('reconciler'), ('editor'), ('closer'), ('fixture')) connections(name);
SELECT * FROM finish();
ROLLBACK;
