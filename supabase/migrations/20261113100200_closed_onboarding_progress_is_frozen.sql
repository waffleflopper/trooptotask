-- A completed or cancelled onboarding keeps the progress it closed with. Ticking a checkbox or moving a paperwork stage
-- on a closed packet used to succeed for any member who could manage the packet, which rewrote the history shown for a
-- finished packet. The progress columns now refuse a change unless the parent packet is in progress, for every caller.
-- Reconciliation only runs on in-progress packets, so no definer function needs an exception. The parent row is read
-- without a lock: locking it would invert the order reconcile_onboarding_packet takes (parent, then progress) and
-- deadlock against it. Notes and the removal of an inactive step are not progress and stay open.
CREATE FUNCTION onboarding_private.require_open_onboarding_for_progress() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_status text;
BEGIN
  SELECT packet.status INTO v_status FROM public.personnel_onboardings AS packet
  WHERE packet.organization_id = NEW.organization_id AND packet.id = NEW.onboarding_id;
  IF v_status IS NOT NULL AND v_status <> 'in_progress' THEN
    RAISE EXCEPTION 'This onboarding is %, so its step progress can no longer change', v_status USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION onboarding_private.require_open_onboarding_for_progress() OWNER TO postgres;
REVOKE ALL ON FUNCTION onboarding_private.require_open_onboarding_for_progress() FROM PUBLIC;

CREATE TRIGGER require_open_onboarding_for_progress BEFORE UPDATE OF completed, current_stage ON public.onboarding_step_progress
  FOR EACH ROW WHEN (OLD.completed IS DISTINCT FROM NEW.completed OR OLD.current_stage IS DISTINCT FROM NEW.current_stage)
  EXECUTE FUNCTION onboarding_private.require_open_onboarding_for_progress();
