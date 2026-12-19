# Calendar header baseline

Can an agent keep a save pending across Settings tabs and report the right value when a newer read wins? [The case](../../cases/calendar-header-save/evaluator.md) failed both checks on the original PR. The tests also guard against a late reply from another Unit.

Fetch the historical PR as described in the case. Use the [runner commands](../../README.md#commands) with case `calendar-header-save`, experiment `header-baseline` and arm `current`. Run Codex first. If it passes, try Claude. Stop at the first valid behavioral failure. Record both hidden checks and any unavailable verification. This is a search for a case with room to fail, so it cannot compare models or measure the effect of feedback.
