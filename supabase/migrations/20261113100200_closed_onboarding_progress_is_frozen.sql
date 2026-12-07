CREATE FUNCTION onboarding_private.require_open_onboarding_for_progress() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
DECLARE
  v_status text;
BEGIN
  IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Onboarding progress changes require READ COMMITTED' USING ERRCODE = '25001';
  END IF;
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
