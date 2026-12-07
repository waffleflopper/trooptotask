-- A Group never changes Organization. Membership scopes and group-lane daily assignments name Groups by id and are
-- checked against the Organization when written, so a Group that moved left the first Organization's scopes and
-- assignments pointing at a Group of another Organization. `authenticated` holds UPDATE on groups.organization_id and
-- the update policy passes for an owner of both Organizations, so the column is closed here, for every caller.
CREATE FUNCTION organization_private.require_group_organization_unchanged() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
BEGIN
  RAISE EXCEPTION 'A Group cannot move to another Organization' USING ERRCODE = '23514';
END;
$$;

ALTER FUNCTION organization_private.require_group_organization_unchanged() OWNER TO postgres;
REVOKE ALL ON FUNCTION organization_private.require_group_organization_unchanged() FROM PUBLIC;

CREATE TRIGGER require_group_organization_unchanged BEFORE UPDATE OF organization_id ON public.groups
  FOR EACH ROW WHEN (OLD.organization_id IS DISTINCT FROM NEW.organization_id)
  EXECUTE FUNCTION organization_private.require_group_organization_unchanged();
