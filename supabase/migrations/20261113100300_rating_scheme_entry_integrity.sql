-- A Rating Scheme entry never rates a Soldier by themselves, and its period never ends before it starts. Neither the
-- entry form nor the API refused a rater, intermediate rater or senior rater equal to the rated Person, or a period
-- whose end came before its start, and the table had no CHECK for either (the only start/end pair without one).
--
-- A trigger enforces both, and checks only what a write sets. A CHECK constraint, even one added NOT VALID, runs again
-- on every later UPDATE of its row, so a stored entry that already breaks a rule would have refused unrelated writes,
-- among them the ON DELETE SET NULL that clears a deleted reviewer or rater and so aborted deleting an unrelated
-- archived Person or a retention batch. The trigger refuses:
--   * an insert, or an update that changes either period date, when the period ends before it starts;
--   * an insert, or an update that changes the rated Person or a rater column, when that rater is the rated Person.
-- Clearing a rater can never create self-rating, so the foreign key clearing one is never refused. Any stored entry that
-- already breaks a rule keeps its values and keeps accepting writes that leave the rule's columns alone. Find such
-- entries with:
--   SELECT id FROM public.rating_scheme_entries
--   WHERE rating_period_start > rating_period_end
--      OR rated_person_id IN (rater_person_id, intermediate_rater_person_id, senior_rater_person_id);
CREATE FUNCTION organization_private.require_rating_scheme_entry_integrity() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
DECLARE
  prior public.rating_scheme_entries;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    prior := OLD;
  END IF;
  IF (NEW.rating_period_start IS DISTINCT FROM prior.rating_period_start
      OR NEW.rating_period_end IS DISTINCT FROM prior.rating_period_end)
    AND NEW.rating_period_start > NEW.rating_period_end
  THEN
    RAISE EXCEPTION 'The rating period cannot end before it starts' USING ERRCODE = '23514';
  END IF;
  IF ((NEW.rated_person_id IS DISTINCT FROM prior.rated_person_id
        OR NEW.rater_person_id IS DISTINCT FROM prior.rater_person_id)
      AND NEW.rater_person_id = NEW.rated_person_id)
    OR ((NEW.rated_person_id IS DISTINCT FROM prior.rated_person_id
        OR NEW.intermediate_rater_person_id IS DISTINCT FROM prior.intermediate_rater_person_id)
      AND NEW.intermediate_rater_person_id = NEW.rated_person_id)
    OR ((NEW.rated_person_id IS DISTINCT FROM prior.rated_person_id
        OR NEW.senior_rater_person_id IS DISTINCT FROM prior.senior_rater_person_id)
      AND NEW.senior_rater_person_id = NEW.rated_person_id)
  THEN
    RAISE EXCEPTION 'The rated Soldier cannot be their own rater, intermediate rater or senior rater'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION organization_private.require_rating_scheme_entry_integrity() OWNER TO postgres;
REVOKE ALL ON FUNCTION organization_private.require_rating_scheme_entry_integrity() FROM PUBLIC;

CREATE TRIGGER require_rating_scheme_entry_integrity BEFORE INSERT OR UPDATE OF rated_person_id, rater_person_id,
    intermediate_rater_person_id, senior_rater_person_id, rating_period_start, rating_period_end
  ON public.rating_scheme_entries
  FOR EACH ROW EXECUTE FUNCTION organization_private.require_rating_scheme_entry_integrity();
