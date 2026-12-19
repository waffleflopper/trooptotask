On the Calendar, a leader scrolls to a month they have not opened yet. While that month is still loading, another member saves a change in the same Unit, and the Calendar refreshes its data in place. Sometimes the month that was loading then shows duty assignments and time away from before the refresh, and the refreshed rows for the same days are gone. The two disagree with each other: a day can show leave from the new data and a duty from the old data. They stay wrong until the page is reloaded.

It does not happen every time. It happens when the slow read answers while the refresh is still arriving, and it is worse when the leader had also asked for a fresh read of the duty assignments for that month. Switching Unit already behaves correctly, and must keep doing so.

Fix it so a refresh is never overwritten by an answer to a read sent before it began, without dropping answers to reads sent after it began. Follow the repository's own instructions for checks and evidence.
