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

export function refreshCriticalTasksWorkspace(): void {
	void invalidate('app:critical-tasks-data');
}
