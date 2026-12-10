CREATE FUNCTION onboarding_private.refuse_progress_of_closed_onboarding() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_status text;
BEGIN
  IF pg_catalog.current_setting('transaction_isolation') NOT IN ('read committed', 'read uncommitted') THEN
    RAISE EXCEPTION 'Onboarding progress changes require READ COMMITTED' USING ERRCODE = '25001';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock_shared(
    pg_catalog.hashtextextended('onboarding-packet:' || NEW.onboarding_id::text, 0));
  SELECT packet.status INTO v_status FROM public.personnel_onboardings AS packet
  WHERE packet.organization_id = NEW.organization_id AND packet.id = NEW.onboarding_id;
  IF v_status IS NOT NULL AND v_status <> 'in_progress' THEN
    RAISE EXCEPTION 'This onboarding is %, so its step progress can no longer change', v_status USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION onboarding_private.refuse_progress_of_closed_onboarding() OWNER TO postgres;
REVOKE ALL ON FUNCTION onboarding_private.refuse_progress_of_closed_onboarding() FROM PUBLIC;

CREATE TRIGGER refuse_progress_of_closed_onboarding BEFORE UPDATE OF completed, current_stage ON public.onboarding_step_progress
  FOR EACH ROW WHEN (OLD.completed IS DISTINCT FROM NEW.completed OR OLD.current_stage IS DISTINCT FROM NEW.current_stage)
  EXECUTE FUNCTION onboarding_private.refuse_progress_of_closed_onboarding();

CREATE FUNCTION onboarding_private.wait_for_progress_edits_of_closing_onboarding() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('onboarding-packet:' || NEW.id::text, 0));
  RETURN NEW;
END;
$$;

ALTER FUNCTION onboarding_private.wait_for_progress_edits_of_closing_onboarding() OWNER TO postgres;
REVOKE ALL ON FUNCTION onboarding_private.wait_for_progress_edits_of_closing_onboarding() FROM PUBLIC;

CREATE TRIGGER wait_for_progress_edits_of_closing_onboarding BEFORE UPDATE OF status ON public.personnel_onboardings
  FOR EACH ROW WHEN (OLD.status = 'in_progress' AND NEW.status IS DISTINCT FROM 'in_progress')
  EXECUTE FUNCTION onboarding_private.wait_for_progress_edits_of_closing_onboarding();

CREATE FUNCTION onboarding_private.packet_step_positions(p_sort_orders integer[]) RETURNS integer[]
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  SELECT pg_catalog.array_agg(
    (CASE WHEN spread.highest > 2147483647 THEN spread.place - 1 ELSE spread.apart END)::integer
    ORDER BY spread.place)
  FROM (
    SELECT numbered.place, numbered.apart, pg_catalog.max(numbered.apart) OVER () AS highest
    FROM (
      SELECT listed.place,
        pg_catalog.max(listed.sort_order - listed.place) OVER (ORDER BY listed.place) + listed.place AS apart
      FROM pg_catalog.unnest(p_sort_orders) WITH ORDINALITY AS listed(sort_order, place)
    ) AS numbered
  ) AS spread
$$;

ALTER FUNCTION onboarding_private.packet_step_positions(p_sort_orders integer[]) OWNER TO postgres;
REVOKE ALL ON FUNCTION onboarding_private.packet_step_positions(p_sort_orders integer[]) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.start_onboarding_packet(p_organization_id uuid, p_personnel_id uuid, p_template_id uuid, p_started_at date, p_steps jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  packet public.personnel_onboardings%ROWTYPE;
  result_steps jsonb;
BEGIN
  IF auth.uid() IS NULL OR p_organization_id IS NULL
    OR public.can_edit_onboarding(p_organization_id) IS NOT TRUE
    OR onboarding_private.onboarding_personnel_scope_matches(p_organization_id, p_personnel_id) IS NOT TRUE
  THEN
    RAISE EXCEPTION 'Onboarding start is not allowed' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.onboarding_templates AS t
  WHERE t.organization_id = p_organization_id AND t.id = p_template_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Onboarding template not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_started_at IS NULL THEN
    RAISE EXCEPTION 'Onboarding start date is required' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.personnel_onboardings (
    organization_id, personnel_id, template_id, started_at, status, completed_at, cancelled_at
  ) VALUES (
    p_organization_id, p_personnel_id, p_template_id, p_started_at, 'in_progress', NULL, NULL
  ) RETURNING * INTO packet;

  IF public.can_edit_onboarding(p_organization_id) IS NOT TRUE
    OR onboarding_private.onboarding_personnel_scope_matches(p_organization_id, p_personnel_id) IS NOT TRUE
  THEN
    RAISE EXCEPTION 'Onboarding start is not allowed' USING ERRCODE = '42501';
  END IF;

  WITH definition AS (
    SELECT s.*, pg_catalog.row_number() OVER (ORDER BY s.sort_order, s.id) AS place
    FROM public.onboarding_template_steps AS s
    WHERE s.organization_id = p_organization_id AND s.template_id = p_template_id
  ), packet_order AS (
    SELECT onboarding_private.packet_step_positions(pg_catalog.array_agg(d.sort_order ORDER BY d.place)) AS positions
    FROM definition AS d
  ), saved AS (
    INSERT INTO public.onboarding_step_progress (
      organization_id, onboarding_id, template_step_id, step_name, step_type,
      training_type_id, stages, sort_order, completed, current_stage, notes, active
    ) SELECT p_organization_id, packet.id, s.id, s.name, s.step_type,
      s.training_type_id, s.stages, packet_order.positions[s.place::integer],
      NOT public.feature_is_off(p_organization_id, 'training') AND s.step_type = 'training' AND s.training_type_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM public.personnel_trainings AS record
        WHERE record.organization_id = p_organization_id
          AND record.personnel_id = p_personnel_id
          AND record.training_type_id = s.training_type_id
      ),
      CASE WHEN s.step_type = 'paperwork' AND jsonb_typeof(s.stages) = 'array'
        THEN s.stages->>0 ELSE NULL END, '[]'::jsonb, true
    FROM definition AS s CROSS JOIN packet_order
    ORDER BY s.place
    RETURNING *
  ) SELECT coalesce(jsonb_agg(to_jsonb(saved) ORDER BY saved.sort_order, saved.id), '[]'::jsonb)
    INTO result_steps FROM saved;

  IF public.can_edit_onboarding(p_organization_id) IS NOT TRUE
    OR onboarding_private.onboarding_personnel_scope_matches(p_organization_id, p_personnel_id) IS NOT TRUE
  THEN
    RAISE EXCEPTION 'Onboarding start is not allowed' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object('onboarding', to_jsonb(packet), 'steps', result_steps);
END;
$$;

CREATE OR REPLACE FUNCTION public.reconcile_onboarding_packet(p_organization_id uuid, p_onboarding_id uuid, p_new_template_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  packet public.personnel_onboardings%ROWTYPE;
  definition record;
  saved public.onboarding_step_progress%ROWTYPE;
  selected_template_id uuid;
  matched_ids uuid[] := ARRAY[]::uuid[];
  has_stages boolean;
  reset_stage boolean;
  result_steps jsonb;
BEGIN
  IF auth.uid() IS NULL OR p_organization_id IS NULL
    OR public.member_access_has_capability(p_organization_id, 'onboarding', 'configure') IS NOT TRUE
  THEN
    RAISE EXCEPTION 'Onboarding configuration is not allowed' USING ERRCODE = '42501';
  END IF;

  SELECT po.* INTO packet
  FROM public.personnel_onboardings AS po
  WHERE po.organization_id = p_organization_id AND po.id = p_onboarding_id
    AND onboarding_private.onboarding_personnel_scope_matches(p_organization_id, po.personnel_id)
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Onboarding not found' USING ERRCODE = 'P0002';
  END IF;

  IF public.member_access_has_capability(p_organization_id, 'onboarding', 'configure') IS NOT TRUE
    OR onboarding_private.onboarding_personnel_scope_matches(p_organization_id, packet.personnel_id) IS NOT TRUE
  THEN
    RAISE EXCEPTION 'Onboarding configuration is not allowed' USING ERRCODE = '42501';
  END IF;
  IF packet.status <> 'in_progress' THEN
    RAISE EXCEPTION 'Only in-progress onboardings can be reconciled' USING ERRCODE = 'P0001';
  END IF;

  selected_template_id := coalesce(p_new_template_id, packet.template_id);
  IF selected_template_id IS NULL THEN
    RAISE EXCEPTION 'Cannot resync: template has been deleted' USING ERRCODE = 'P0001';
  END IF;
  PERFORM 1 FROM public.onboarding_templates AS t
  WHERE t.organization_id = p_organization_id AND t.id = selected_template_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Onboarding template not found' USING ERRCODE = 'P0002';
  END IF;

  PERFORM 1 FROM public.onboarding_step_progress AS progress
  WHERE progress.organization_id = p_organization_id AND progress.onboarding_id = p_onboarding_id
  ORDER BY progress.id FOR UPDATE;
  IF public.member_access_has_capability(p_organization_id, 'onboarding', 'configure') IS NOT TRUE
    OR onboarding_private.onboarding_personnel_scope_matches(p_organization_id, packet.personnel_id) IS NOT TRUE
  THEN
    RAISE EXCEPTION 'Onboarding configuration is not allowed' USING ERRCODE = '42501';
  END IF;

  FOR definition IN
    WITH ordered AS (
      SELECT s.*, pg_catalog.row_number() OVER (ORDER BY s.sort_order, s.id) AS place
      FROM public.onboarding_template_steps AS s
      WHERE s.organization_id = p_organization_id AND s.template_id = selected_template_id
    ), packet_order AS (
      SELECT onboarding_private.packet_step_positions(pg_catalog.array_agg(o.sort_order ORDER BY o.place)) AS positions
      FROM ordered AS o
    )
    SELECT ordered.*, packet_order.positions[ordered.place::integer] AS packet_position
    FROM ordered CROSS JOIN packet_order
    ORDER BY ordered.place
  LOOP
    SELECT progress.* INTO saved
    FROM public.onboarding_step_progress AS progress
    WHERE progress.organization_id = p_organization_id AND progress.onboarding_id = p_onboarding_id
      AND progress.template_step_id = definition.id AND NOT (progress.id = ANY(matched_ids))
    ORDER BY progress.id LIMIT 1;

    IF NOT FOUND AND packet.template_id IS NULL THEN
      SELECT progress.* INTO saved
      FROM public.onboarding_step_progress AS progress
      WHERE progress.organization_id = p_organization_id AND progress.onboarding_id = p_onboarding_id
        AND progress.template_step_id IS NULL AND progress.active
        AND progress.step_name = definition.name AND progress.step_type = definition.step_type
        AND NOT (progress.id = ANY(matched_ids))
      ORDER BY progress.id LIMIT 1;
    END IF;

    has_stages := definition.step_type = 'paperwork' AND CASE
      WHEN jsonb_typeof(definition.stages) = 'array' THEN jsonb_array_length(definition.stages) > 0
      ELSE false END;
    IF saved.id IS NOT NULL THEN
      reset_stage := has_stages AND saved.current_stage IS NOT NULL
        AND NOT (definition.stages @> jsonb_build_array(saved.current_stage));
      UPDATE public.onboarding_step_progress AS progress SET
        template_step_id = definition.id, active = true,
        step_name = definition.name, step_type = definition.step_type,
        training_type_id = definition.training_type_id, stages = definition.stages,
        sort_order = definition.packet_position,
        current_stage = CASE WHEN reset_stage THEN definition.stages->>0 ELSE progress.current_stage END,
        completed = CASE WHEN reset_stage THEN false ELSE progress.completed END
      WHERE progress.organization_id = p_organization_id AND progress.onboarding_id = p_onboarding_id
        AND progress.id = saved.id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Onboarding configuration is not allowed' USING ERRCODE = '42501';
      END IF;
      matched_ids := array_append(matched_ids, saved.id);
    ELSE
      INSERT INTO public.onboarding_step_progress (
        organization_id, onboarding_id, template_step_id, step_name, step_type,
        training_type_id, stages, sort_order, completed, current_stage, notes, active
      ) VALUES (
        p_organization_id, p_onboarding_id, definition.id, definition.name, definition.step_type,
        definition.training_type_id, definition.stages, definition.packet_position, false,
        CASE WHEN has_stages THEN definition.stages->>0 ELSE NULL END, '[]'::jsonb, true
      ) RETURNING * INTO saved;
      matched_ids := array_append(matched_ids, saved.id);
    END IF;
  END LOOP;

  UPDATE public.onboarding_step_progress AS progress SET active = false
  WHERE progress.organization_id = p_organization_id AND progress.onboarding_id = p_onboarding_id
    AND progress.active AND NOT (progress.id = ANY(matched_ids));
  UPDATE public.personnel_onboardings AS po SET template_id = selected_template_id
  WHERE po.organization_id = p_organization_id AND po.id = p_onboarding_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Onboarding configuration is not allowed' USING ERRCODE = '42501';
  END IF;

  IF public.member_access_has_capability(p_organization_id, 'onboarding', 'configure') IS NOT TRUE
    OR onboarding_private.onboarding_personnel_scope_matches(p_organization_id, packet.personnel_id) IS NOT TRUE
  THEN
    RAISE EXCEPTION 'Onboarding configuration is not allowed' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(jsonb_agg(to_jsonb(progress) ORDER BY progress.sort_order, progress.id), '[]'::jsonb)
  INTO result_steps FROM public.onboarding_step_progress AS progress
  WHERE progress.organization_id = p_organization_id AND progress.onboarding_id = p_onboarding_id;
  RETURN jsonb_build_object(
    'onboarding_id', p_onboarding_id, 'template_id', selected_template_id,
    'old_template_id', packet.template_id, 'steps', result_steps
  );
END;
$$;

WITH placed AS (
  SELECT progress.id, progress.onboarding_id, progress.sort_order,
    pg_catalog.row_number() OVER (
      PARTITION BY progress.onboarding_id
      ORDER BY progress.sort_order, coalesce(progress.template_step_id, progress.id), progress.id
    ) AS place
  FROM public.onboarding_step_progress AS progress
), packet_order AS (
  SELECT placed.onboarding_id,
    onboarding_private.packet_step_positions(pg_catalog.array_agg(placed.sort_order ORDER BY placed.place)) AS positions
  FROM placed
  GROUP BY placed.onboarding_id
)
UPDATE public.onboarding_step_progress AS progress SET sort_order = packet_order.positions[placed.place::integer]
FROM placed JOIN packet_order USING (onboarding_id)
WHERE progress.id = placed.id AND progress.sort_order <> packet_order.positions[placed.place::integer];
