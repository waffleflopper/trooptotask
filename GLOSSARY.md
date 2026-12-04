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
