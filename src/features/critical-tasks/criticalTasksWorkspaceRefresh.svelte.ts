let refreshRequested = $state(false);

// The workspace omits completions for archived tasks, so a restore attempt refreshes it after the next navigation.
export function requestCriticalTasksWorkspaceRefresh(): void {
	refreshRequested = true;
}

/** Whether a refresh was requested since the last call. */
export function takeCriticalTasksWorkspaceRefresh(): boolean {
	const requested = refreshRequested;
	refreshRequested = false;
	return requested;
}
