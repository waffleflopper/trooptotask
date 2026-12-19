import type { goto } from '$app/navigation';
import { protectNavigation, type Resume, type WorkState } from '$lib/stores/core/unsavedWork.svelte';
import { toastStore } from '$lib/stores/toast.svelte';

function onBlocked() {
	toastStore.info('Save or cancel your changes before leaving.');
}

function stillSaving() {
	toastStore.info('Your changes are still saving. Try again when the save finishes.');
}

export function guardUnsavedWork(
	read: () => WorkState,
	prompt: (resume: Resume, destination: URL) => void = onBlocked,
	onSaving = stillSaving
) {
	return protectNavigation({ read, prompt, onSaving, onBlocked });
}

export function confirmDiscard(read: () => WorkState, replace = true, onSaving?: () => void) {
	let pending = $state.raw<Resume | null>(null);
	const proceed = guardUnsavedWork(read, (resume) => (pending = resume), onSaving);
	function cancel() {
		pending = null;
	}
	return {
		get open() {
			return pending !== null && read() === 'dirty';
		},
		cancel,
		confirm() {
			const resume = pending;
			cancel();
			resume?.(replace);
		},
		saved(href: string, options?: Parameters<typeof goto>[1]) {
			cancel();
			return proceed(href, options);
		}
	};
}
