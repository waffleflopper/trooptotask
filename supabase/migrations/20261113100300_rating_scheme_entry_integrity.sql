-- A Rating Scheme entry never rates a Soldier by themselves, and its period never ends before it starts. Neither the
-- entry form nor the API refused a rater, intermediate rater or senior rater equal to the rated Person, or a period
-- whose end came before its start, and the table had no CHECK for either (the only start/end pair without one).
--
-- Both constraints are NOT VALID: they apply to every new row and every row updated from now on, but this migration
-- does not scan the rows already stored, so it cannot fail on production data that already breaks a rule. Any row that
-- does break one keeps its values, and the next UPDATE of that row (an edit, an archive, a workflow move, or the
-- foreign key that clears a deleted rater) is refused until its rater or period is corrected. Find such rows with:
--   SELECT id FROM public.rating_scheme_entries
--   WHERE rating_period_start > rating_period_end
--      OR rated_person_id IN (rater_person_id, intermediate_rater_person_id, senior_rater_person_id);
-- Once that returns nothing, ALTER TABLE public.rating_scheme_entries VALIDATE CONSTRAINT <name> checks the rest.
ALTER TABLE public.rating_scheme_entries
  ADD CONSTRAINT rating_scheme_entries_period_order_check
    CHECK (rating_period_start <= rating_period_end) NOT VALID,
  ADD CONSTRAINT rating_scheme_entries_no_self_rating_check
    CHECK (rater_person_id IS DISTINCT FROM rated_person_id
      AND intermediate_rater_person_id IS DISTINCT FROM rated_person_id
      AND senior_rater_person_id IS DISTINCT FROM rated_person_id) NOT VALID;
