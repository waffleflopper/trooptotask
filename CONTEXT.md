# TroopToTask V1

## Language

### Organizations, accounts, and access

**Organization**:
The boundary that owns operational data, Groups, membership, and settings.
_Avoid_: Account, Unit, tenant, workspace as the product name

**Group**:
A configurable subdivision of an Organization's roster, used for grouping, filtering, and scoped access.
_Avoid_: Element, squad, platoon, section, team as the product model name

**Sub-group**:
A Group inside another Group.
_Avoid_: A separate permission model or membership role

**Group HQ**:
The People directly in a Group that has sub-groups. Rollups show them as their own row, named for the Group.
_Avoid_: Leadership, staff

**User Account**:
A person's sign-in identity and authentication settings, independent of Organization membership and roster records.
_Avoid_: Organization, Personnel Record

**User Profile**:
Personal details attached to a User Account, such as name and rank. They are independent of Personnel Record data and do not automatically link or synchronize with it.
_Avoid_: Personnel Record

**Organization Membership**:
The relationship between a User Account and one Organization.
_Avoid_: Account activation, invitation

**Organization Member**:
A User Account with an Organization Membership.
_Avoid_: Soldier, Personnel Record, bare User when membership matters

**Access Request**:
A request for reviewed entry into TroopToTask; approval authorizes account setup, not Organization membership.
_Avoid_: Organization Invitation, registration invite

**Account Setup Link**:
A time-limited link issued for an approved Access Request so the recipient can activate a User Account and choose a password.
_Avoid_: Temporary password, magic login, organization invite

**Organization Invitation**:
An invitation to join a specific Organization with defined member access, separate from approval to enter the platform and the Account Setup Link.
_Avoid_: Access Request, Account Setup Link

**Platform Administration**:
Administration of TroopToTask-wide concerns such as accounts, Organizations, reviewed access, and suspension, separate from Organization membership.
_Avoid_: Organization admin

**Error Group**:
Recorded failures that share one signature, counted once for the platform operator. A group stays Open until the operator resolves it, and the same failure recurring reopens it.
_Avoid_: Bug report, error log

**Error Reference**:
The UUID the server gives one recorded failure. Feedback that carries it links to the Error Group only when the sender owns the reference.
_Avoid_: Request ID, ticket number

### Member authority and scope

**Membership Role**:
The fixed Organization-governance role on a membership.
_Avoid_: Member Preset, Duty Role, bare Role

**Organization Governance Action**:
An action concerning Organization access, settings, or destructive Organization state, distinct from normal feature work.
_Avoid_: Feature capability

**Member Preset**:
The default feature-access bundle assigned to a member, adjusted by explicit capability overrides.
_Avoid_: Membership Role, Team Leader, Full Editor

**Feature Lane**:
A product feature's independent permission area. Its ownership is independent of navigation or page placement.
_Avoid_: Page permission, shared permission bucket

**Lane workspace**:
The records a Feature Lane's pages show for one Organization, as far as the viewer's Capability Map and Scope Set reach. This is not the Organization itself, which is never called a workspace.
_Avoid_: hydration, held workspace, workspace for the Organization

**Capability Level**:
Authority within a Feature Lane. Operating means day-to-day work; configuring means changing the lane's settings or workflow shape, without granting Organization governance.
_Avoid_: Membership Role, legacy permission flag

**Capability Map**:
The member's effective Capability Level for each Feature Lane after preset defaults and explicit overrides.
_Avoid_: Role permissions

**Scope Set**:
The positive grant of Organization-wide access or one or more whole Groups, each including its sub-groups, shared across scoped Feature Lanes. Scope reaches down, never up.
_Avoid_: Team Leader role, per-feature scope matrix

**Policy Action**:
A named user workflow whose authorization meaning is independent of the route, page, or control used to request it.
_Avoid_: Button permission

**Policy Overlay**:
An additional rule that can affect authorization beyond Membership Role, capabilities, and scope, such as an owner-only restriction.
_Avoid_: Member Preset

**Organization setup**:
The owner's guided pass through a unit's configuration.
_Avoid_: Onboarding, which is personnel in-processing; wizard; getting started checklist

**Policy Decision**:
The allow-or-deny result for a Policy Action after relevant authority, scope, and overlays are considered, with a reason that can explain the result.
_Avoid_: Checkbox, hidden button as access enforcement

**Feature switch**:
A unit-wide setting that turns a feature off for every member, owners included.
_Avoid_: Feature flag, which names a release toggle; Capability Level `none`

**Strength floor**:
The duty strength percent at or above which a unit's availability reads as healthy.
_Avoid_: Readiness goal, which applies to Training

### People and leader records

**Personnel Record**:
An Organization's roster record for a person, whether or not that person has a User Account or Organization Membership.
_Avoid_: User, member, Soldier when discussing the stored record

**Soldier**:
The military-facing person represented by a Personnel Record.
_Avoid_: Personnel Record when referring to the person

**Roster**:
The collection of Personnel Records for an Organization, optionally narrowed by Group, person, or search.
_Avoid_: List of users

**Personnel**:
The feature owning roster administration and Soldiers' leader records.
_Avoid_: Member manager

**Duty Role**:
A person's local functional role, billet, or position title. Clinic Role is legacy compatibility wording for this same concept.
_Avoid_: Clinic Role in new product copy, bare Role

**Rank**:
The military grade recorded on a Personnel Record.
_Avoid_: Grade, pay grade as the product field name

**MOS**:
The military occupational specialty code recorded on a Personnel Record.
_Avoid_: Job, specialty

**Soldier Data Sheet**:
The extended information on a Soldier's Personnel Record, after the Army Soldier Data Sheet.
_Avoid_: Extended info when naming the full concept

**Follow-Up**:
A leader-created action item tied to a Soldier, such as a counseling reminder, award recommendation, or developmental goal.
_Avoid_: Leader Note, task or to-do as the product name

**Leader Note**:
A leader's observation, accomplishment, or assessment recorded against a Soldier, such as material for an NCOER or award justification. An action to complete is a Follow-Up.
_Avoid_: Follow-Up when no action is required

**Counseling Record**:
A record of a completed counseling session tied to a Soldier, including its uploaded PDF and session details. It records completed counseling rather than a signature or form-building workflow.
_Avoid_: Leader Note, Evaluation

**Document**:
A general-purpose file stored with a Soldier's Personnel Record for leader reference, such as a certificate or scanned data sheet, distinct from a Counseling Record.
_Avoid_: Attachment, upload as the stored item's name

### Calendar and assignments

**Calendar**:
The feature for availability, daily assignments, duty rosters, special days, Events and Taskings.
_Avoid_: Leave tracker

**Availability Status**:
A person's availability, duty limitation, or absence over one or more dates, classified by a Status Type.
_Avoid_: Event, appointment when the availability state is meant

**Status Type**:
An Organization-defined availability category, such as leave, school, training, appointment, or sick call.
_Avoid_: Calendar color

**Assignment Type**:
An Organization-defined kind of Calendar assignment, used to identify a Daily Assignment Slot.
_Avoid_: Duty Role

**Daily Assignment Slot**:
One Calendar assignment position identified by date and Assignment Type within an Organization.
_Avoid_: Duplicate assignment row

**Duty roster**:
The settings on a person-assigned Assignment Type that pick who pulls it in turn: its Pool, its weekend rule and its excusals. The DA 6 form shows it.
_Avoid_: bare Roster, which is the Personnel roster

**Pool**:
The people a Duty roster picks from on a day: everyone its rules match, less the excused.
_Avoid_: Roster members

**Track**:
One run of detail days a Duty roster counts on its own.
_Avoid_: Column set, list

**Count**:
A person's number on a Track: detail days since they last pulled the duty. The highest count pulls next, and a count is always derived from assignments and statuses.
_Avoid_: Score, points, stored count

**DA 6 form**:
One period of a Duty roster's record, shown as a DA Form 6.
_Avoid_: sheet as the stored record

**Starting number**:
A person's count going into a DA 6 form's first day on a Track, carried from the last form or typed from a paper DA 6.
_Avoid_: Initial count, seed

**Event**:
Something the unit runs, supports or should know about, over one or more whole dates. Its host is this Organization or a named outside unit, and its coordinator is an Organization member who is the point of contact; neither grants access. An Event with nothing asked of the unit is awareness only.
_Avoid_: Availability Status, appointment, tasking when the Event itself is meant

**Event cancellation**:
The explicit end of an Event that keeps it on record. Deleting an Event is a separate action that removes it.
_Avoid_: Delete, which removes the Event; archive

**Event Activity**:
The record of an Event's creation and changes, written by the database.
_Avoid_: Audit log, history

**Tasking**:
An outcome the unit owes by a date, owned by exactly one Group or by the Organization itself. It stands alone or sits under one Event, and linking or unlinking it later keeps the same Tasking and its history.
_Avoid_: Task, mission, assignment when a Daily Assignment is meant

**Responsibility**:
Who owns a Tasking: one Group, or the Organization when no single Group does. Organization level is always chosen, never assumed.
_Avoid_: Owner, assignee

**Suspense**:
The date a Tasking's outcome is due. It marks no one as busy; execution dates do that.
_Avoid_: Deadline, due date in product copy

**Equipment requirement**:
A named item a Tasking needs. It never changes the Tasking's status.
_Avoid_: Supply, gear list

**Checklist item**:
One step on a Tasking's flat, ordered list. It never changes the Tasking's status.
_Avoid_: Subtask, to-do

**Tasking Activity**:
The record of a Tasking's changes and status moves, written by the database.
_Avoid_: Audit log, history

**Pick**:
A Person chosen to carry out a Tasking.
_Avoid_: Assignment, participant in product copy

**Needs review**:
A pick whose Person was archived or left the responsible Group and its sub-groups after being picked.
_Avoid_: Invalid, stale

**Staffing advisory**:
Availability or another active Tasking that overlaps a candidate's execution dates, shown in the picker for awareness. It never blocks a pick.
_Avoid_: Blocker, availability check

**Availability gap**:
A counted pick whose Availability entries, together, leave an execution day of their Tasking uncovered. Availability saved from the Tasking's Set availability is marked as set for that Tasking, so it never counts as a Conflict with it.
_Avoid_: Conflict, missing status

**Event work phase**:
Where a Tasking sits against its Event: preparation, execution or closeout.
_Avoid_: Stage, before/after

**Summary row**:
The one-line, non-opening row a Group-scoped reader gets for another Group's or the Organization's Tasking under a shared Event: responsible Group or Organization, outcome, status, picked of required and suspense. It never carries people, instructions, a block reason, equipment, checklist or Activity, and grants no access to the Tasking. A standalone Tasking outside the reader's scope has none.
_Avoid_: Preview, stub

**Date review**:
The list of an Event's active Taskings that its date change left outside the new dates or in another phase. Nothing is moved for the operator; each Tasking opens its own edit.
_Avoid_: Cascade, auto-shift

**Calendar projection**:
The Events, Suspenses and commitments a Calendar range shows. A Tasking the reader cannot see, and a person outside the reader's roster scope, are absent rather than hidden. It never creates Availability entries or Daily Assignment Slots and never changes availability counts.
_Avoid_: Calendar overlay, marker feed

**Commitment**:
A person's picked execution dates on an active Tasking. A pick marked Needs review has none.
_Avoid_: Busy, assignment

**Tasking attention**:
The Dashboard's Needs you rows for active Taskings: one row per Tasking under its most urgent kind (Overdue, Blocked or Short), plus a Conflict row for each counted pick whose Availability marks them unavailable during the Tasking's execution dates, unless that Availability was set for the Tasking.
_Avoid_: Alert, task list

**Forecast lane**:
A row of marks under the Dashboard's 14-day strength forecast that never changes its availability numbers.
_Avoid_: Overlay, timeline

**DONSA**:
A day of no scheduled activities, represented as a Calendar special day; Training Holiday is also appropriate military-facing wording.
_Avoid_: Closure, org closure in product copy

### Training, onboarding, and evaluations

**Training**:
The feature for Training Types, completion records, matrix views, and training reports, with its own Feature Lane.
_Avoid_: Critical Tasks, certification tracker only

**Training Type**:
An Organization-defined training requirement with applicability and expiration behavior.
_Avoid_: Critical Task, certification row

**Critical Tasks**:
The independently authorized feature for individual critical task (ICT) libraries, completions, and readiness reporting.
_Avoid_: Training when naming the feature or its authority

**Critical Task**:
An Organization-defined ICT requirement tracked by Critical Tasks.
_Avoid_: Training Type

**Currency Status**:
Whether a dated requirement is current as of a particular date. Currency alone does not establish applicability, exemption, or readiness.
_Avoid_: Readiness, compliance

**Readiness**:
The proportion of applicable requirements counted as ready. Expiring requirements count as ready.
_Avoid_: Currency Status

**Readiness goal**:
An Organization's target Training readiness percent. Training Reports uses it for the forecast goal line, readiness bands and horizon tone.
_Avoid_: Readiness threshold, which names the separate Critical Tasks constant

**Lapse**:
The date a ready requirement becomes expired; the first day it is no longer ready.
_Avoid_: Expiration date

**Onboarding**:
The feature for template-driven in-processing workflows and progress tracking.
_Avoid_: Account setup, checklist feature

**Onboarding Template**:
A reusable, ordered in-processing workflow definition.
_Avoid_: Active onboarding record, checklist

**Rating Scheme**:
The independently authorized feature tracking rated people, rating relationships, and evaluation workflows. Evals is its navigation label, not a separate domain.
_Avoid_: Personnel metadata

**Evaluation**:
The military evaluation context supported by Rating Scheme relationships and tracking. Its one lifecycle state is its workflow step. Whether an Evaluation is listed on the Rating Scheme is a separate fact, set by archiving and restoring it. Completing an Evaluation does not archive it, and an archived Evaluation keeps its step.
_Avoid_: Training, counseling, a separate record status

**Change of Rater**:
The action that completes an open Evaluation as a Change of Rater report and opens the next Evaluation for the new rater.
_Avoid_: A status value

**Rated Individual**:
The person represented by a Personnel Record whose evaluation relationships are tracked in a Rating Scheme entry.
_Avoid_: Subject, evaluatee, assignee

**Rater**:
The Personnel Record or leader recorded as responsible for evaluating a Rated Individual.
_Avoid_: Reviewer when referring to evaluation duty

**Organization Data Export**:
An Organization-scoped export of operational data for leader review, backup, or migration support.
_Avoid_: Database dump, separate Feature Lane
