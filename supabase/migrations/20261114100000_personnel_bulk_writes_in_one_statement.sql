-- A bulk Group move or field change must save for every Person or for none.
-- PostgREST writes `.in('id', ids)` into the address of the database request and refuses an address past
-- about 200 ids, so the server split a long list into pieces. A database error in a later piece then left the
-- earlier pieces saved. These two functions take the ids in the request body and write them in one statement.
--
-- Both run with the caller's rights (SECURITY INVOKER), so row-level security, column grants, triggers and
-- foreign keys decide exactly as they do for a direct UPDATE of public.personnel. Nothing here changes a table,
-- a policy or an existing function, so the app version that runs today is unaffected.

-- Moves each listed Person from the Group they are expected to be in to the Group named for them. A Person who
-- is archived, who is in another Organization, or who is no longer in the expected Group is left alone. Answers
-- the ids it moved. A NULL Group means Unassigned.
CREATE FUNCTION public.move_personnel_to_groups(
  p_organization_id uuid, p_personnel_ids uuid[], p_from_group_ids uuid[], p_to_group_ids uuid[]
) RETURNS uuid[]
LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_count integer := cardinality(p_personnel_ids);
  v_moved uuid[];
BEGIN
  IF v_count IS NULL
    OR v_count IS DISTINCT FROM cardinality(p_from_group_ids)
    OR v_count IS DISTINCT FROM cardinality(p_to_group_ids) THEN
    RAISE EXCEPTION 'Each Person needs the Group they are in and the Group to move to' USING ERRCODE = '22023';
  END IF;
  IF v_count > 1000 THEN
    RAISE EXCEPTION 'Move at most 1000 People at a time' USING ERRCODE = '22023';
  END IF;
  IF array_position(p_personnel_ids, NULL::uuid) IS NOT NULL
    OR (SELECT count(DISTINCT listed.id) FROM unnest(p_personnel_ids) AS listed(id)) <> v_count THEN
    RAISE EXCEPTION 'Each Person can be moved once' USING ERRCODE = '22023';
  END IF;

  WITH moved AS (
    UPDATE public.personnel AS p SET group_id = m.to_group_id
    FROM unnest(p_personnel_ids, p_from_group_ids, p_to_group_ids) AS m(person_id, from_group_id, to_group_id)
    WHERE p.organization_id = p_organization_id
      AND p.id = m.person_id
      AND p.archived_at IS NULL
      AND p.group_id IS NOT DISTINCT FROM m.from_group_id
    RETURNING p.id
  )
  SELECT coalesce(array_agg(moved.id), '{}'::uuid[]) INTO v_moved FROM moved;
  RETURN v_moved;
END;
$$;
REVOKE ALL ON FUNCTION public.move_personnel_to_groups(uuid, uuid[], uuid[], uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.move_personnel_to_groups(uuid, uuid[], uuid[], uuid[]) TO authenticated, service_role;
COMMENT ON FUNCTION public.move_personnel_to_groups(uuid, uuid[], uuid[], uuid[]) IS
  'Moves active People between Groups in one statement, so a move saves for everyone or no one. Takes parallel lists of Person, expected Group and new Group. Runs with the caller''s rights. Answers the ids it moved.';

-- Sets one of rank, mos, clinic_role or ets to the same value for the listed active People of the Organization.
-- Answers the ids it changed. The value of ets is a date.
CREATE FUNCTION public.set_personnel_field(
  p_organization_id uuid, p_personnel_ids uuid[], p_field text, p_value text
) RETURNS uuid[]
LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_updated uuid[];
BEGIN
  IF p_personnel_ids IS NULL OR p_value IS NULL THEN
    RAISE EXCEPTION 'Choose People and a value' USING ERRCODE = '22023';
  END IF;
  IF cardinality(p_personnel_ids) > 1000 THEN
    RAISE EXCEPTION 'Change at most 1000 People at a time' USING ERRCODE = '22023';
  END IF;

  IF p_field = 'rank' THEN
    WITH updated AS (
      UPDATE public.personnel AS p SET rank = p_value
      WHERE p.organization_id = p_organization_id AND p.id = ANY (p_personnel_ids) AND p.archived_at IS NULL
      RETURNING p.id
    )
    SELECT coalesce(array_agg(updated.id), '{}'::uuid[]) INTO v_updated FROM updated;
  ELSIF p_field = 'mos' THEN
    WITH updated AS (
      UPDATE public.personnel AS p SET mos = p_value
      WHERE p.organization_id = p_organization_id AND p.id = ANY (p_personnel_ids) AND p.archived_at IS NULL
      RETURNING p.id
    )
    SELECT coalesce(array_agg(updated.id), '{}'::uuid[]) INTO v_updated FROM updated;
  ELSIF p_field = 'clinic_role' THEN
    WITH updated AS (
      UPDATE public.personnel AS p SET clinic_role = p_value
      WHERE p.organization_id = p_organization_id AND p.id = ANY (p_personnel_ids) AND p.archived_at IS NULL
      RETURNING p.id
    )
    SELECT coalesce(array_agg(updated.id), '{}'::uuid[]) INTO v_updated FROM updated;
  ELSIF p_field = 'ets' THEN
    WITH updated AS (
      UPDATE public.personnel AS p SET ets = p_value::date
      WHERE p.organization_id = p_organization_id AND p.id = ANY (p_personnel_ids) AND p.archived_at IS NULL
      RETURNING p.id
    )
    SELECT coalesce(array_agg(updated.id), '{}'::uuid[]) INTO v_updated FROM updated;
  ELSE
    RAISE EXCEPTION 'That field cannot be set for many People at once' USING ERRCODE = '22023';
  END IF;
  RETURN v_updated;
END;
$$;
REVOKE ALL ON FUNCTION public.set_personnel_field(uuid, uuid[], text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_personnel_field(uuid, uuid[], text, text) TO authenticated, service_role;
COMMENT ON FUNCTION public.set_personnel_field(uuid, uuid[], text, text) IS
  'Sets rank, mos, clinic_role or ets for many active People in one statement, so a change saves for everyone or no one. Runs with the caller''s rights. Answers the ids it changed.';
