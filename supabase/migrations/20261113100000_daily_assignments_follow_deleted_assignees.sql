-- A daily assignment names its assignee in a text column with no foreign key, so deleting a Person or a Group left the
-- row behind. The row no longer resolved through personnel or groups, so nobody could see or clear it, and its slot
-- (organization, assignment type, date) stayed taken for every member. Deleting the assignee now deletes its daily
-- assignments dated today or later in the same statement, whoever deletes it. The trigger is SECURITY DEFINER because
-- the deleting member may not hold calendar edit access to the assignee's lane.
--
-- Assignments dated before today stay. They are served duty: the duty roster reads a deleted assignee's past days
-- (list_roster_detail_days, roster_form_effective_start) and a form stays locked by duty a deleted Person served.
-- The Organization has no time zone, so today is the UTC date, as it is for the roster.
CREATE FUNCTION calendar_private.delete_assignments_of_deleted_assignees() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  DELETE FROM public.daily_assignments AS assignment
  USING deleted_assignees AS deleted
  WHERE assignment.organization_id = deleted.organization_id
    AND assignment.assignee_id = deleted.id::text
    AND assignment.date >= (pg_catalog.now() AT TIME ZONE 'UTC')::date;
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

-- One-time cleanup of the slots earlier deletions already locked: assignments dated today or later whose assignee is
-- neither a Person nor a Group of their own Organization. The audit trigger records each removal as a cleared
-- assignment with no member named. Past assignments of deleted assignees stay, as above.
DELETE FROM public.daily_assignments AS assignment
WHERE assignment.date >= (pg_catalog.now() AT TIME ZONE 'UTC')::date
  AND NOT EXISTS (
    SELECT 1 FROM public.personnel AS person
    WHERE person.organization_id = assignment.organization_id AND person.id::text = assignment.assignee_id)
  AND NOT EXISTS (
    SELECT 1 FROM public.groups AS team
    WHERE team.organization_id = assignment.organization_id AND team.id::text = assignment.assignee_id);
