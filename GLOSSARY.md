# TroopToTask

TroopToTask manages a military unit's people, Calendar, training and daily duties. This glossary names the concepts that recur in code, reviews and issues.

## Calendar data

**Lane workspace**:
The data one feature lane carries into the browser for one Organization and access scope, along with its loading, ready and refresh state.
_Avoid_: page data, bootstrap

**Refresh**:
A Lane workspace reading its carried data again in the same scope, keeping what is on screen until the new data arrives.
_Avoid_: reload, reread

**Range coordinator**:
The one place under the Calendar layout that reads Calendar days beyond the months the Calendar **Lane workspace** carries, shared by every screen there.
_Avoid_: range loader, calendar loader

**Need**:
The days a mounted Calendar screen shows, declared to the **Range coordinator** so that it holds them for as long as the screen is open.

**Held days**:
The days, per collection, whose rows the Calendar currently holds, whether carried by the **Lane workspace** or read by the **Range coordinator**.
_Avoid_: loaded range, cached days

**Reread**:
Reading given days fresh whether or not they are **held days**, because someone waits on the answer, such as after a write whose reply was lost or refused.
_Avoid_: reload, refresh, reconcile

**Roster recovery**:
A **Reread** of the affected assignment dates after the duty roster changes during a preview. Those dates stay blocked for editing until the current assignments arrive.

## Training

**Training requirement**:
One training type required of one Soldier. Optional training, exemptions and training that does not apply to that Soldier are excluded.

**Training readiness**:
The percentage of **Training requirements** that are current on a given day. A completion stays current through its expiration date, including both warning windows. Only missing or expired requirements reduce readiness.

## Words people read

**Unit**:
What people see for an Organization: the switcher, breadcrumbs, settings, emails and messages all say unit. Code, routes, identifiers and database values keep Organization.
_Avoid_: organization, org, company (in text a user reads)

**Evaluations**:
The rating scheme lane and its page, named the same in the sidebar, breadcrumb, page title and messages. The `evals` route and identifiers keep their names.
_Avoid_: Evals, eval

**Two-factor**:
Sign-in with an authenticator code on top of the password. Operators must use it, and members may turn it on.
_Avoid_: MFA, 2FA

**Record completion**:
Entering that a person completed a Critical Task, with its date and how it was validated.
_Avoid_: log completion, add completion, ICTL entry
