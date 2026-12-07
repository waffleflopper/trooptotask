CREATE FUNCTION calendar_private.latest_local_date(p_at timestamp with time zone) RETURNS date
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  SELECT ((p_at AT TIME ZONE 'UTC') + interval '14 hours')::date;
$$;

ALTER FUNCTION calendar_private.latest_local_date(p_at timestamp with time zone) OWNER TO postgres;
REVOKE ALL ON FUNCTION calendar_private.latest_local_date(p_at timestamp with time zone) FROM PUBLIC;

CREATE FUNCTION calendar_private.delete_assignments_of_deleted_assignees() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_now timestamp with time zone;
  v_cutoff date;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM deleted_assignees) THEN
    RETURN NULL;
  END IF;
  IF pg_catalog.current_setting('transaction_isolation') NOT IN ('read committed', 'read uncommitted') THEN
    RAISE EXCEPTION 'Deleting Personnel or Groups requires READ COMMITTED' USING ERRCODE = '25001';
  END IF;
  v_now := pg_catalog.clock_timestamp();
  v_cutoff := calendar_private.latest_local_date(v_now);
  DELETE FROM public.daily_assignments AS assignment
  USING deleted_assignees AS deleted, public.assignment_types AS lane
  WHERE assignment.organization_id = deleted.organization_id
    AND assignment.assignee_id = deleted.id::text
    AND assignment.date > v_cutoff
    AND lane.id = assignment.assignment_type_id
    AND NOT EXISTS (
      SELECT 1 FROM public.personnel AS person
      WHERE lane.assign_to = 'personnel'
        AND person.organization_id = assignment.organization_id AND person.id::text = assignment.assignee_id)
    AND NOT EXISTS (
      SELECT 1 FROM public.groups AS team
      WHERE lane.assign_to = 'group'
        AND team.organization_id = assignment.organization_id AND team.id::text = assignment.assignee_id);
  DELETE FROM public.roster_swaps AS swap
  USING deleted_assignees AS deleted
  WHERE swap.organization_id = deleted.organization_id
    AND deleted.id::text IN (swap.first_held_by, swap.second_held_by)
    AND swap.first_date >= (v_now AT TIME ZONE 'UTC')::date - 1
    AND NOT EXISTS (
      SELECT 1 FROM public.personnel AS person
      WHERE person.organization_id = swap.organization_id AND person.id = deleted.id);
  RETURN NULL;
END;
$$;

ALTER FUNCTION calendar_private.delete_assignments_of_deleted_assignees() OWNER TO postgres;
REVOKE ALL ON FUNCTION calendar_private.delete_assignments_of_deleted_assignees() FROM PUBLIC;

CREATE TRIGGER delete_assignments_of_deleted_assignees AFTER DELETE ON public.personnel
  REFERENCING OLD TABLE AS deleted_assignees FOR EACH STATEMENT
  EXECUTE FUNCTION calendar_private.delete_assignments_of_deleted_assignees();
CREATE TRIGGER delete_assignments_of_deleted_assignees AFTER DELETE ON public.groups
  REFERENCING OLD TABLE AS deleted_assignees FOR EACH STATEMENT
  EXECUTE FUNCTION calendar_private.delete_assignments_of_deleted_assignees();

CREATE FUNCTION calendar_private.lock_daily_assignment_assignee() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_assign_to text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.organization_id IS NOT DISTINCT FROM NEW.organization_id
      AND OLD.assignee_id IS NOT DISTINCT FROM NEW.assignee_id
      AND NEW.date <= calendar_private.latest_local_date(pg_catalog.clock_timestamp())
    THEN
      RETURN NULL;
    END IF;
  END IF;
  SELECT lane.assign_to INTO v_assign_to FROM public.assignment_types AS lane WHERE lane.id = NEW.assignment_type_id;
  IF v_assign_to = 'group' THEN
    PERFORM 1 FROM public.groups AS team
    WHERE team.organization_id = NEW.organization_id AND team.id::text = NEW.assignee_id
    FOR KEY SHARE;
  ELSE
    PERFORM 1 FROM public.personnel AS person
    WHERE person.organization_id = NEW.organization_id AND person.id::text = NEW.assignee_id
    FOR KEY SHARE;
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The assignee of a daily assignment must be a Person or Group of its Organization'
      USING ERRCODE = '23503';
  END IF;
  RETURN NULL;
END;
$$;

ALTER FUNCTION calendar_private.lock_daily_assignment_assignee() OWNER TO postgres;
REVOKE ALL ON FUNCTION calendar_private.lock_daily_assignment_assignee() FROM PUBLIC;

CREATE TRIGGER lock_assignee_of_new_daily_assignment AFTER INSERT ON public.daily_assignments
  FOR EACH ROW EXECUTE FUNCTION calendar_private.lock_daily_assignment_assignee();
CREATE TRIGGER lock_assignee_of_changed_daily_assignment AFTER UPDATE OF organization_id, assignee_id, assignment_type_id, date ON public.daily_assignments
  FOR EACH ROW WHEN (OLD.organization_id IS DISTINCT FROM NEW.organization_id OR OLD.assignee_id IS DISTINCT FROM NEW.assignee_id
    OR OLD.assignment_type_id IS DISTINCT FROM NEW.assignment_type_id OR OLD.date IS DISTINCT FROM NEW.date)
  EXECUTE FUNCTION calendar_private.lock_daily_assignment_assignee();

CREATE FUNCTION calendar_private.lock_daily_assignment_assignees(p_organization_id uuid, p_named text[], p_displaced text[]) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_people text[];
  v_groups text[];
BEGIN
  IF public.member_access_has_capability(p_organization_id, 'calendar', 'operate') IS NOT TRUE THEN
    RAISE EXCEPTION 'Calendar assignment operation is not allowed' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.organizations AS organization WHERE organization.id = p_organization_id FOR KEY SHARE;
  SELECT coalesce(pg_catalog.array_agg(locked.id), '{}') INTO v_people FROM (
    SELECT person.id::text AS id FROM public.personnel AS person
    WHERE person.organization_id = p_organization_id AND person.id::text = ANY(p_named || p_displaced)
    ORDER BY person.id
    FOR KEY SHARE
  ) AS locked;
  SELECT coalesce(pg_catalog.array_agg(locked.id), '{}') INTO v_groups FROM (
    SELECT team.id::text AS id FROM public.groups AS team
    WHERE team.organization_id = p_organization_id AND team.id::text = ANY(p_named || p_displaced)
    ORDER BY team.id
    FOR KEY SHARE
  ) AS locked;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.unnest(p_named) AS named(id)
    WHERE pg_catalog.btrim(named.id) <> '' AND named.id <> ALL(v_people || v_groups)
  ) THEN
    RAISE EXCEPTION 'The assignee of a daily assignment must be a Person or Group of its Organization'
      USING ERRCODE = '23503';
  END IF;
END;
$$;

ALTER FUNCTION calendar_private.lock_daily_assignment_assignees(p_organization_id uuid, p_named text[], p_displaced text[]) OWNER TO postgres;
REVOKE ALL ON FUNCTION calendar_private.lock_daily_assignment_assignees(p_organization_id uuid, p_named text[], p_displaced text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION calendar_private.lock_daily_assignment_assignees(p_organization_id uuid, p_named text[], p_displaced text[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.replace_daily_assignment_slots(p_organization_id uuid, p_replace_days date[], p_slots jsonb) RETURNS SETOF public.daily_assignments
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $_$
DECLARE
  slot jsonb;
  slot_date date;
  slot_type uuid;
  slot_assignee text;
  affected_date date;
  affected_days date[];
  normalized_slots jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NULL
    OR p_organization_id IS NULL
    OR public.member_access_has_capability(p_organization_id, 'calendar', 'operate') IS NOT TRUE
  THEN
    RAISE EXCEPTION 'Calendar assignment operation is not allowed' USING ERRCODE = '42501';
  END IF;

  IF p_replace_days IS NULL OR p_slots IS NULL OR jsonb_typeof(p_slots) <> 'array'
    OR array_position(p_replace_days, NULL) IS NOT NULL
    OR cardinality(p_replace_days) + jsonb_array_length(p_slots) = 0
    OR cardinality(p_replace_days) > 1000 OR jsonb_array_length(p_slots) > 1000
    OR (SELECT count(*) FROM unnest(p_replace_days) AS day(value)) <> (
      SELECT count(DISTINCT value) FROM unnest(p_replace_days) AS day(value)
    )
  THEN
    RAISE EXCEPTION 'Invalid Calendar assignment replacement' USING ERRCODE = '22023';
  END IF;

  FOR slot IN SELECT value FROM jsonb_array_elements(p_slots)
  LOOP
    IF jsonb_typeof(slot) IS DISTINCT FROM 'object'
      OR jsonb_typeof(slot->'date') IS DISTINCT FROM 'string'
      OR jsonb_typeof(slot->'assignment_type_id') IS DISTINCT FROM 'string'
      OR jsonb_typeof(slot->'assignee_id') IS DISTINCT FROM 'string'
      OR (slot->>'date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    THEN
      RAISE EXCEPTION 'Invalid Calendar assignment slot' USING ERRCODE = '22023';
    END IF;

    BEGIN
      slot_date := (slot->>'date')::date;
      slot_type := (slot->>'assignment_type_id')::uuid;
    EXCEPTION
      WHEN invalid_datetime_format OR datetime_field_overflow OR invalid_text_representation THEN
        RAISE EXCEPTION 'Invalid Calendar assignment slot' USING ERRCODE = '22023';
    END;
    slot_assignee := btrim(slot->>'assignee_id');
    IF to_char(slot_date, 'YYYY-MM-DD') <> slot->>'date' THEN
      RAISE EXCEPTION 'Invalid Calendar assignment date' USING ERRCODE = '22023';
    END IF;
    IF slot_assignee <> '' AND public.can_edit_daily_assignment_record(
      p_organization_id, slot_type, slot_assignee
    ) IS NOT TRUE THEN
      RAISE EXCEPTION 'Calendar assignment operation is not allowed' USING ERRCODE = '42501';
    END IF;

    normalized_slots := normalized_slots || jsonb_build_array(jsonb_build_object(
      'date', slot_date, 'assignment_type_id', slot_type, 'assignee_id', slot_assignee
    ));
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(normalized_slots)
      AS item(date date, assignment_type_id uuid, assignee_id text)
    GROUP BY item.date, item.assignment_type_id HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate Calendar assignment slot' USING ERRCODE = '22023';
  END IF;

  affected_days := ARRAY(
    SELECT DISTINCT day FROM (
      SELECT unnest(p_replace_days) AS day
      UNION ALL
      SELECT item.date AS day FROM jsonb_to_recordset(normalized_slots)
        AS item(date date, assignment_type_id uuid, assignee_id text)
    ) AS affected ORDER BY day
  );

  FOREACH affected_date IN ARRAY affected_days
  LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext(p_organization_id::text), pg_catalog.hashtext(affected_date::text)
    );
  END LOOP;

  PERFORM calendar_private.lock_daily_assignment_assignees(
    p_organization_id,
    ARRAY(
      SELECT item.assignee_id FROM jsonb_to_recordset(normalized_slots)
        AS item(date date, assignment_type_id uuid, assignee_id text)
    ),
    ARRAY(
      SELECT existing.assignee_id FROM public.daily_assignments AS existing
      WHERE existing.organization_id = p_organization_id
        AND existing.date = ANY(affected_days)
        AND (existing.date = ANY(p_replace_days) OR EXISTS (
          SELECT 1 FROM jsonb_to_recordset(normalized_slots)
            AS item(date date, assignment_type_id uuid, assignee_id text)
          WHERE item.date = existing.date AND item.assignment_type_id = existing.assignment_type_id
        ))
    )
  );

  IF calendar_private.can_replace_daily_assignment_rows(
    p_organization_id, p_replace_days, normalized_slots
  ) IS NOT TRUE THEN
    RAISE EXCEPTION 'Assignment slot unavailable' USING ERRCODE = 'P0001';
  END IF;

  DELETE FROM public.daily_assignments AS existing
  WHERE existing.organization_id = p_organization_id
    AND existing.date = ANY(affected_days)
    AND (
      (existing.date = ANY(p_replace_days) AND NOT EXISTS (
        SELECT 1 FROM jsonb_to_recordset(normalized_slots)
          AS item(date date, assignment_type_id uuid, assignee_id text)
        WHERE item.date = existing.date
          AND item.assignment_type_id = existing.assignment_type_id
          AND item.assignee_id <> ''
      ))
      OR EXISTS (
        SELECT 1 FROM jsonb_to_recordset(normalized_slots)
          AS item(date date, assignment_type_id uuid, assignee_id text)
        WHERE item.date = existing.date
          AND item.assignment_type_id = existing.assignment_type_id
          AND item.assignee_id = ''
      )
    );

  INSERT INTO public.daily_assignments AS existing (organization_id, assignment_type_id, date, assignee_id)
  SELECT p_organization_id, item.assignment_type_id, item.date, item.assignee_id
  FROM jsonb_to_recordset(normalized_slots)
    AS item(date date, assignment_type_id uuid, assignee_id text)
  WHERE item.assignee_id <> ''
  ORDER BY item.date, item.assignment_type_id
  ON CONFLICT (organization_id, assignment_type_id, date)
  DO UPDATE SET assignee_id = EXCLUDED.assignee_id
    WHERE existing.assignee_id IS DISTINCT FROM EXCLUDED.assignee_id;

  RETURN QUERY
    SELECT saved.* FROM public.daily_assignments AS saved
    JOIN jsonb_to_recordset(normalized_slots)
      AS item(date date, assignment_type_id uuid, assignee_id text)
      ON item.date = saved.date AND item.assignment_type_id = saved.assignment_type_id
    WHERE saved.organization_id = p_organization_id AND item.assignee_id <> ''
    ORDER BY saved.date, saved.assignment_type_id;
END;
$_$;

CREATE OR REPLACE FUNCTION public.swap_roster_days(p_organization_id uuid, p_assignment_type_id uuid, p_first_date date, p_first_was text, p_second_date date, p_second_was text, p_today date) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  first_row public.daily_assignments%ROWTYPE;
  second_row public.daily_assignments%ROWTYPE;
  swap_row public.roster_swaps%ROWTYPE;
  affected_date date;
BEGIN
  PERFORM calendar_private.require_roster_swap_access(p_organization_id, p_today);
  PERFORM 1 FROM public.organizations AS organization
  WHERE organization.id = p_organization_id FOR KEY SHARE;
  PERFORM 1 FROM public.assignment_types t WHERE t.organization_id = p_organization_id
    AND t.id = p_assignment_type_id AND t.assign_to = 'personnel' FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Both days need a person-assigned duty' USING ERRCODE = 'RSW06';
  END IF;
  IF p_first_date IS NULL OR p_second_date IS NULL OR p_first_date = p_second_date THEN
    RAISE EXCEPTION 'Choose two different days' USING ERRCODE = 'RSW03';
  END IF;
  IF p_first_date < p_today OR p_second_date < p_today THEN
    RAISE EXCEPTION 'Swap only today or later days' USING ERRCODE = 'RSW02';
  END IF;
  FOR affected_date IN SELECT day FROM unnest(ARRAY[p_first_date, p_second_date]) day ORDER BY day LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext(p_organization_id::text), pg_catalog.hashtext(affected_date::text));
  END LOOP;
  PERFORM calendar_private.lock_daily_assignment_assignees(
    p_organization_id, ARRAY[p_first_was, p_second_was], '{}');
  PERFORM 1 FROM public.daily_assignments a
  WHERE a.organization_id = p_organization_id AND a.assignment_type_id = p_assignment_type_id
    AND a.date IN (p_first_date, p_second_date) ORDER BY a.date FOR UPDATE;
  SELECT * INTO first_row FROM public.daily_assignments a WHERE a.organization_id = p_organization_id
    AND a.assignment_type_id = p_assignment_type_id AND a.date = p_first_date;
  SELECT * INTO second_row FROM public.daily_assignments a WHERE a.organization_id = p_organization_id
    AND a.assignment_type_id = p_assignment_type_id AND a.date = p_second_date;
  IF first_row.id IS NULL OR second_row.id IS NULL
    OR btrim(first_row.assignee_id) = '' OR btrim(second_row.assignee_id) = '' THEN
    RAISE EXCEPTION 'Both days need an assigned person' USING ERRCODE = 'RSW04';
  END IF;
  IF first_row.assignee_id IS DISTINCT FROM p_first_was OR second_row.assignee_id IS DISTINCT FROM p_second_was THEN
    RAISE EXCEPTION 'The roster changed since this preview' USING ERRCODE = 'RSW01';
  END IF;
  IF first_row.assignee_id = second_row.assignee_id THEN
    RAISE EXCEPTION 'Choose days held by two different people' USING ERRCODE = 'RSW05';
  END IF;
  IF EXISTS (SELECT 1 FROM public.roster_swaps s
    WHERE s.organization_id = p_organization_id AND s.assignment_type_id = p_assignment_type_id
      AND (s.first_date IN (p_first_date, p_second_date) OR s.second_date IN (p_first_date, p_second_date))) THEN
    RAISE EXCEPTION 'One of these days is already in a swap' USING ERRCODE = 'RSW07';
  END IF;
  PERFORM pg_catalog.set_config('calendar.roster_write', '', true);
  UPDATE public.daily_assignments SET assignee_id = second_row.assignee_id WHERE id = first_row.id;
  UPDATE public.daily_assignments SET assignee_id = first_row.assignee_id WHERE id = second_row.id;
  INSERT INTO public.roster_swaps(organization_id, assignment_type_id, first_date, first_held_by, first_source,
    second_date, second_held_by, second_source, created_by)
  VALUES (p_organization_id, p_assignment_type_id, LEAST(p_first_date, p_second_date),
    CASE WHEN p_first_date < p_second_date THEN first_row.assignee_id ELSE second_row.assignee_id END,
    CASE WHEN p_first_date < p_second_date THEN first_row.source ELSE second_row.source END,
    GREATEST(p_first_date, p_second_date),
    CASE WHEN p_first_date < p_second_date THEN second_row.assignee_id ELSE first_row.assignee_id END,
    CASE WHEN p_first_date < p_second_date THEN second_row.source ELSE first_row.source END, auth.uid())
  RETURNING * INTO swap_row;
  PERFORM calendar_private.require_roster_swap_access(p_organization_id, p_today);
  RETURN jsonb_build_object('swap', to_jsonb(swap_row), 'saved', (
    SELECT jsonb_agg(to_jsonb(a) ORDER BY a.date) FROM public.daily_assignments a
    WHERE a.id IN (first_row.id, second_row.id)));
END;
$$;

CREATE OR REPLACE FUNCTION public.undo_roster_swap(p_organization_id uuid, p_swap_id uuid, p_today date) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  swap_row public.roster_swaps%ROWTYPE;
  affected_date date;
BEGIN
  PERFORM calendar_private.require_roster_swap_access(p_organization_id, p_today);
  SELECT * INTO swap_row FROM public.roster_swaps WHERE organization_id = p_organization_id AND id = p_swap_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The roster changed since this preview' USING ERRCODE = 'RSW01';
  END IF;
  IF swap_row.first_date < p_today THEN
    RAISE EXCEPTION 'A swap cannot be undone after either day has passed' USING ERRCODE = 'RSW02';
  END IF;
  FOR affected_date IN SELECT day FROM unnest(ARRAY[swap_row.first_date, swap_row.second_date]) day ORDER BY day LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext(p_organization_id::text), pg_catalog.hashtext(affected_date::text));
  END LOOP;
  PERFORM calendar_private.lock_daily_assignment_assignees(
    p_organization_id, ARRAY[swap_row.first_held_by, swap_row.second_held_by], '{}');
  PERFORM 1 FROM public.daily_assignments a
  WHERE a.organization_id = p_organization_id AND a.assignment_type_id = swap_row.assignment_type_id
    AND a.date IN (swap_row.first_date, swap_row.second_date) ORDER BY a.date FOR UPDATE;
  DELETE FROM public.roster_swaps WHERE organization_id = p_organization_id AND id = p_swap_id RETURNING * INTO swap_row;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The roster changed since this preview' USING ERRCODE = 'RSW01';
  END IF;
  PERFORM pg_catalog.set_config('calendar.roster_write',
    CASE WHEN swap_row.first_source = 'roster' THEN 'on' ELSE '' END, true);
  UPDATE public.daily_assignments a SET assignee_id = swap_row.first_held_by, source = swap_row.first_source
  WHERE a.organization_id = p_organization_id AND a.assignment_type_id = swap_row.assignment_type_id
    AND a.date = swap_row.first_date;
  PERFORM pg_catalog.set_config('calendar.roster_write',
    CASE WHEN swap_row.second_source = 'roster' THEN 'on' ELSE '' END, true);
  UPDATE public.daily_assignments a SET assignee_id = swap_row.second_held_by, source = swap_row.second_source
  WHERE a.organization_id = p_organization_id AND a.assignment_type_id = swap_row.assignment_type_id
    AND a.date = swap_row.second_date;
  PERFORM pg_catalog.set_config('calendar.roster_write', '', true);
  PERFORM calendar_private.require_roster_swap_access(p_organization_id, p_today);
  RETURN jsonb_build_object('swap', to_jsonb(swap_row), 'saved', (
    SELECT jsonb_agg(to_jsonb(a) ORDER BY a.date) FROM public.daily_assignments a
    WHERE a.organization_id = p_organization_id AND a.assignment_type_id = swap_row.assignment_type_id
      AND a.date IN (swap_row.first_date, swap_row.second_date)));
END;
$$;

CREATE OR REPLACE FUNCTION public.set_roster_starting_numbers(p_actor uuid, p_organization_id uuid, p_assignment_type_id uuid, p_form_id uuid, p_today date, p_numbers jsonb, p_repicks jsonb) RETURNS SETOF public.daily_assignments
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $_$
DECLARE
  v_form public.roster_forms%ROWTYPE;
  v_mode text;
  v_tracks text[];
  v_slots jsonb;
  v_day date;
BEGIN
  IF p_actor IS NULL OR p_organization_id IS NULL OR p_assignment_type_id IS NULL OR p_form_id IS NULL
    OR p_numbers IS NULL OR pg_catalog.jsonb_typeof(p_numbers) <> 'array'
    OR p_repicks IS NULL OR pg_catalog.jsonb_typeof(p_repicks) <> 'array'
    OR EXISTS (
      SELECT 1 FROM pg_catalog.jsonb_array_elements(p_numbers) AS n(value)
      WHERE pg_catalog.jsonb_typeof(n.value) IS DISTINCT FROM 'object'
        OR (n.value ->> 'personnel_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        OR pg_catalog.jsonb_typeof(n.value -> 'track') IS DISTINCT FROM 'string'
        OR pg_catalog.jsonb_typeof(n.value -> 'count') IS DISTINCT FROM 'number'
        OR (n.value ->> 'count') !~ '^[0-9]{1,4}$'
    )
    OR EXISTS (
      SELECT 1 FROM pg_catalog.jsonb_array_elements(p_repicks) AS r(value)
      WHERE pg_catalog.jsonb_typeof(r.value) IS DISTINCT FROM 'object'
        OR (r.value ->> 'date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
        OR (r.value ->> 'assignee_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        OR pg_catalog.jsonb_typeof(r.value -> 'was') IS DISTINCT FROM 'string'
    )
  THEN
    RAISE EXCEPTION 'Invalid starting numbers' USING ERRCODE = '22023';
  END IF;
  p_repicks := coalesce((
    SELECT pg_catalog.jsonb_agg(
      r.value || pg_catalog.jsonb_build_object('assignee_id', (r.value ->> 'assignee_id')::uuid) ORDER BY r.place)
    FROM pg_catalog.jsonb_array_elements(p_repicks) WITH ORDINALITY AS r(value, place)
  ), '[]'::jsonb);
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', p_actor::text, true);

  IF public.can_manage_calendar_configuration(p_organization_id) IS NOT TRUE THEN
    RAISE EXCEPTION 'Calendar configuration is not allowed' USING ERRCODE = '42501';
  END IF;
  IF p_today IS NULL OR pg_catalog.abs(p_today - (pg_catalog.now() AT TIME ZONE 'UTC')::date) > 1 THEN
    RAISE EXCEPTION 'The date on this device is off' USING ERRCODE = 'RSD01';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('roster-form:' || p_assignment_type_id::text, 0)
  );
  PERFORM 1 FROM public.organizations AS organization
  WHERE organization.id = p_organization_id FOR KEY SHARE;
  SELECT roster_weekend_mode INTO v_mode FROM public.assignment_types
  WHERE organization_id = p_organization_id AND id = p_assignment_type_id AND assign_to = 'personnel'
  FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Assignment type not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT * INTO v_form FROM public.roster_forms
  WHERE organization_id = p_organization_id AND assignment_type_id = p_assignment_type_id AND ends_on IS NULL
  FOR UPDATE;
  IF NOT FOUND OR v_form.id <> p_form_id THEN
    RAISE EXCEPTION 'The DA 6 form changed' USING ERRCODE = 'RSF01';
  END IF;

  IF EXISTS (SELECT 1 FROM public.roster_starting_numbers WHERE form_id = v_form.id AND origin = 'carried')
    OR EXISTS (
      SELECT 1 FROM public.daily_assignments a
      WHERE a.organization_id = p_organization_id AND a.assignment_type_id = p_assignment_type_id
        AND a.date BETWEEN public.roster_form_effective_start(v_form) AND p_today
        AND NOT EXISTS (SELECT 1 FROM public.groups g WHERE g.organization_id = a.organization_id AND g.id::text = a.assignee_id)
        AND (
          v_mode <> 'none'
          OR (
            pg_catalog.date_part('isodow', a.date) < 6
            AND NOT EXISTS (
              SELECT 1 FROM public.special_days s WHERE s.organization_id = p_organization_id AND s.date = a.date
            )
          )
        )
    )
  THEN
    RAISE EXCEPTION 'The starting numbers are part of the record' USING ERRCODE = 'RSL01';
  END IF;

  v_tracks := CASE v_mode WHEN 'separate' THEN ARRAY['weekday', 'weekend'] WHEN 'none' THEN ARRAY['weekday'] ELSE ARRAY['all'] END;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.jsonb_to_recordset(p_numbers) AS n(personnel_id uuid, track text)
    WHERE n.track <> ALL (v_tracks)
  ) OR EXISTS (
    SELECT 1 FROM pg_catalog.jsonb_to_recordset(p_numbers) AS n(personnel_id uuid, track text)
    GROUP BY n.personnel_id, n.track HAVING pg_catalog.count(*) > 1
  ) OR EXISTS (
    SELECT 1 FROM pg_catalog.jsonb_to_recordset(p_repicks) AS r(date date)
    WHERE r.date <= p_today
  ) THEN
    RAISE EXCEPTION 'Invalid starting numbers' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.jsonb_to_recordset(p_numbers) AS n(personnel_id uuid)
    WHERE n.personnel_id NOT IN (
      SELECT v.personnel_id FROM member_access_private.viewable_personnel('calendar') v
      WHERE v.organization_id = p_organization_id
    )
  ) THEN
    RAISE EXCEPTION 'Person not found' USING ERRCODE = 'P0002';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.jsonb_to_recordset(p_repicks) AS r(assignee_id text)
    WHERE public.can_edit_daily_assignment_record(p_organization_id, p_assignment_type_id, r.assignee_id) IS NOT TRUE
  ) THEN
    RAISE EXCEPTION 'Calendar assignment operation is not allowed' USING ERRCODE = '42501';
  END IF;
  PERFORM calendar_private.lock_daily_assignment_assignees(
    p_organization_id,
    ARRAY(SELECT n.personnel_id::text FROM pg_catalog.jsonb_to_recordset(p_numbers) AS n(personnel_id uuid))
      || ARRAY(SELECT r.assignee_id FROM pg_catalog.jsonb_to_recordset(p_repicks) AS r(assignee_id text)),
    ARRAY(SELECT r.was FROM pg_catalog.jsonb_to_recordset(p_repicks) AS r(was text))
      || ARRAY(SELECT s.personnel_id::text FROM public.roster_starting_numbers AS s WHERE s.form_id = v_form.id)
  );

  PERFORM pg_catalog.set_config('trooptotask.roster_close', 'on', true);
  DELETE FROM public.roster_starting_numbers WHERE form_id = v_form.id;
  INSERT INTO public.roster_starting_numbers (organization_id, form_id, personnel_id, track, count, origin)
  SELECT p_organization_id, v_form.id, n.personnel_id, n.track, n.count, 'typed'
  FROM pg_catalog.jsonb_to_recordset(p_numbers) AS n(personnel_id uuid, track text, count integer);
  PERFORM pg_catalog.set_config('trooptotask.roster_close', '', true);

  IF pg_catalog.jsonb_array_length(p_repicks) = 0 THEN
    RETURN;
  END IF;

  FOR v_day IN
    SELECT DISTINCT r.date FROM pg_catalog.jsonb_to_recordset(p_repicks) AS r(date date) ORDER BY r.date
  LOOP
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext(p_organization_id::text), pg_catalog.hashtext(v_day::text)
    );
  END LOOP;
  IF EXISTS (
    SELECT 1 FROM pg_catalog.jsonb_to_recordset(p_repicks) AS r(date date, was text)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.daily_assignments a
      WHERE a.organization_id = p_organization_id AND a.assignment_type_id = p_assignment_type_id
        AND a.date = r.date AND a.assignee_id = r.was AND a.source = 'roster'
    )
  ) THEN
    RAISE EXCEPTION 'Assignment slot unavailable' USING ERRCODE = 'P0001';
  END IF;

  SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'date', r.date, 'assignment_type_id', p_assignment_type_id, 'assignee_id', r.assignee_id,
    'was', r.was, 'source', 'roster'
  )) INTO v_slots
  FROM pg_catalog.jsonb_to_recordset(p_repicks) AS r(date date, assignee_id text, was text);
  RETURN QUERY SELECT * FROM public.write_roster_assignment_slots(p_actor, p_organization_id, v_slots);
END;
$_$;

WITH cutoff AS MATERIALIZED (
  SELECT calendar_private.latest_local_date(pg_catalog.clock_timestamp()) AS latest
)
DELETE FROM public.daily_assignments AS assignment
USING cutoff, public.assignment_types AS lane
WHERE assignment.date > cutoff.latest
  AND lane.id = assignment.assignment_type_id
  AND NOT EXISTS (
    SELECT 1 FROM public.personnel AS person
    WHERE lane.assign_to = 'personnel'
      AND person.organization_id = assignment.organization_id AND person.id::text = assignment.assignee_id)
  AND NOT EXISTS (
    SELECT 1 FROM public.groups AS team
    WHERE lane.assign_to = 'group'
      AND team.organization_id = assignment.organization_id AND team.id::text = assignment.assignee_id);

DELETE FROM public.roster_swaps AS swap
WHERE swap.first_date >= (pg_catalog.clock_timestamp() AT TIME ZONE 'UTC')::date - 1
  AND EXISTS (
    SELECT 1 FROM pg_catalog.unnest(ARRAY[swap.first_held_by, swap.second_held_by]) AS holder(id)
    WHERE NOT EXISTS (
      SELECT 1 FROM public.personnel AS person
      WHERE person.organization_id = swap.organization_id AND person.id::text = holder.id));
