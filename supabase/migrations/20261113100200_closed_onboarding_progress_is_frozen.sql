-- A completed or cancelled onboarding keeps the progress it closed with. Ticking a checkbox or moving a paperwork stage
-- on a closed packet used to succeed for any member who could manage the packet, which rewrote the history shown for a
-- finished packet. The progress columns now refuse a change unless the parent packet is in progress, for every caller.
-- Reconciliation only runs on in-progress packets, so no definer function needs an exception. Notes and the removal of
-- an inactive step are not progress and stay open.
--
-- The refusal reads the packet status without locking the packet, because reconcile_onboarding_packet locks the packet
-- and then its progress rows, and a progress edit already holds its own row when the trigger runs. Alone, that read
-- misses a cancellation that is still uncommitted, so a tick sent in the same moment committed on a cancelled packet.
-- Closing a packet now takes the same locks as reconciliation, in the same order: the packet row, which the UPDATE
-- already holds when its trigger runs, then every progress row by id. An edit that arrives while a close is open waits
-- on its progress row, then reads the committed status and is refused. An edit that got its row first makes the close
-- wait, and the close lands after it, as if it had been sent second.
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

CREATE FUNCTION onboarding_private.lock_progress_of_closing_onboarding() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  PERFORM 1 FROM public.onboarding_step_progress AS progress
  WHERE progress.organization_id = NEW.organization_id AND progress.onboarding_id = NEW.id
  ORDER BY progress.id
  FOR UPDATE;
  RETURN NEW;
END;
$$;

ALTER FUNCTION onboarding_private.lock_progress_of_closing_onboarding() OWNER TO postgres;
REVOKE ALL ON FUNCTION onboarding_private.lock_progress_of_closing_onboarding() FROM PUBLIC;

CREATE TRIGGER lock_progress_of_closing_onboarding BEFORE UPDATE OF status ON public.personnel_onboardings
  FOR EACH ROW WHEN (OLD.status = 'in_progress' AND NEW.status IS DISTINCT FROM 'in_progress')
  EXECUTE FUNCTION onboarding_private.lock_progress_of_closing_onboarding();
