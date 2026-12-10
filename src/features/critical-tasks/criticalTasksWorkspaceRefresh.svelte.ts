import { invalidate } from '$app/navigation';

let refreshRequested = $state(false);

export function requestArchivedCompletionsRefresh(): void {
	refreshRequested = true;
}

export function takeArchivedCompletionsRefresh(): boolean {
	const requested = refreshRequested;
	refreshRequested = false;
	return requested;
}

/**
 * Re-reads the Critical Tasks workspace. The workspace keeps only the latest completion per Soldier and task, so a
 * removal needs the server to say which earlier completion now stands in for it.
 */
export function refreshCriticalTasksWorkspace(): void {
	void invalidate('app:critical-tasks-data');
}
