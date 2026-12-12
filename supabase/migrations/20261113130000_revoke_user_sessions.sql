-- The provider's admin API cannot sign another user out, and deleting a factor leaves sessions alive.
-- Deleting a session cascades to its refresh tokens and MFA claims, so every refresh is refused afterwards.
CREATE FUNCTION public.revoke_user_sessions(p_user_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  revoked integer;
BEGIN
  DELETE FROM auth.sessions WHERE user_id = p_user_id;
  GET DIAGNOSTICS revoked = ROW_COUNT;
  RETURN revoked;
END;
$$;

REVOKE ALL ON FUNCTION public.revoke_user_sessions(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_user_sessions(uuid) TO service_role;
COMMENT ON FUNCTION public.revoke_user_sessions(uuid) IS
  'Signs one account out everywhere. Server-only: called by the platform two-factor reset after the operator is admitted.';
