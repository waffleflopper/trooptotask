-- A daily assignment names its assignee in a text column with no foreign key, so deleting a Person or a Group left the
-- row behind. The row no longer resolved through personnel or groups, so nobody could see or clear it, and its slot
-- (organization, assignment type, date) stayed taken for every member. Deleting the assignee now deletes its daily
-- assignments dated on or after the latest calendar day anywhere on Earth, in the same statement, whoever deletes it.
-- The trigger is SECURITY DEFINER because the deleting member may not hold calendar edit access to the assignee's lane.
--
-- Earlier days stay. They are served duty: the duty roster reads a deleted assignee's past days
-- (list_roster_detail_days, roster_form_effective_start) and a form stays locked by duty a deleted Person served.
-- The Organization has no time zone, and a member's day can be a day ahead of the UTC date (Guam is 10 hours ahead, so
-- at 00:30 on December 2 there the UTC date is still December 1, and the roster already counts a December 1
-- assignment as served). The cutoff is therefore the date it is now at UTC+14, the farthest-ahead zone. A row dated
-- on or after that day is not past in any zone. A row dated before it may be today for a member far behind UTC, and it
-- stays like any other past day.
--
-- Deleting the assignee also races a save that still sees it. The delete only reaches the rows committed when its
-- trigger runs, so an assignment inserted by a transaction that read the assignee before the delete committed would
-- outlive it. Every insert, and every update of the assignee, now takes a FOR KEY SHARE lock on the Person or Group it
-- names, as a foreign key does. The save waits for an uncommitted delete, and once the delete commits it finds no
-- assignee and is refused. A delete that waits for the save then runs its trigger after the insert is committed.
-- The lock runs AFTER the row, so row level security has already refused any writer who may not name that assignee,
-- with the same 42501 as before. Only a writer the policy let through, or one that bypasses it, reaches the 23503 here,
-- and the lookup can never tell a caller whether an assignee exists in an Organization they cannot write to.
CREATE FUNCTION calendar_private.latest_local_date(p_at timestamp with time zone) RETURNS date
    LANGUAGE sql IMMUTABLE
    SET search_path TO ''
    AS $$
  SELECT ((p_at AT TIME ZONE 'UTC') + interval '14 hours')::date;
$$;

ALTER FUNCTION calendar_private.latest_local_date(p_at timestamp with time zone) OWNER TO postgres;
REVOKE ALL ON FUNCTION calendar_private.latest_local_date(p_at timestamp with time zone) FROM PUBLIC;

CREATE FUNCTION calendar_private.delete_assignments_of_deleted_assignees() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  DELETE FROM public.daily_assignments AS assignment
  USING deleted_assignees AS deleted
  WHERE assignment.organization_id = deleted.organization_id
    AND assignment.assignee_id = deleted.id::text
    AND assignment.date >= calendar_private.latest_local_date(pg_catalog.now());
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

CREATE FUNCTION calendar_private.lock_daily_assignment_assignee() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
BEGIN
  PERFORM 1 FROM public.personnel AS person
  WHERE person.organization_id = NEW.organization_id AND person.id::text = NEW.assignee_id
  FOR KEY SHARE;
  IF NOT FOUND THEN
    PERFORM 1 FROM public.groups AS team
    WHERE team.organization_id = NEW.organization_id AND team.id::text = NEW.assignee_id
    FOR KEY SHARE;
  END IF;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'The assignee of a daily assignment must be a Person or Group of its Organization'
      USING ERRCODE = '23503';
  END IF;
  RETURN NULL;
END;
$$;

ALTER FUNCTION calendar_private.lock_daily_assignment_assignee() OWNER TO postgres;
REVOKE ALL ON FUNCTION calendar_private.lock_daily_assignment_assignee() FROM PUBLIC;

CREATE TRIGGER lock_assignee_of_new_daily_assignment AFTER INSERT ON public.daily_assignments
  FOR EACH ROW EXECUTE FUNCTION calendar_private.lock_daily_assignment_assignee();
CREATE TRIGGER lock_assignee_of_changed_daily_assignment AFTER UPDATE OF organization_id, assignee_id ON public.daily_assignments
  FOR EACH ROW WHEN (OLD.organization_id IS DISTINCT FROM NEW.organization_id OR OLD.assignee_id IS DISTINCT FROM NEW.assignee_id)
  EXECUTE FUNCTION calendar_private.lock_daily_assignment_assignee();

-- One-time cleanup of the slots earlier deletions already locked: assignments dated on or after that cutoff whose
-- assignee is neither a Person nor a Group of their own Organization. The audit trigger records each removal as a
-- cleared assignment with no member named. Earlier assignments of deleted assignees stay, as above.
DELETE FROM public.daily_assignments AS assignment
WHERE assignment.date >= calendar_private.latest_local_date(pg_catalog.now())
  AND NOT EXISTS (
    SELECT 1 FROM public.personnel AS person
    WHERE person.organization_id = assignment.organization_id AND person.id::text = assignment.assignee_id)
  AND NOT EXISTS (
    SELECT 1 FROM public.groups AS team
    WHERE team.organization_id = assignment.organization_id AND team.id::text = assignment.assignee_id);
