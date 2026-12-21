import type { goto } from '$app/navigation';
import { untrack } from 'svelte';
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
	prompt: (resume: Resume, gotoUrl?: URL) => void = onBlocked,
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

/**
 * Guards a form that a shallow history entry holds open. Back only changes `page.state` there, so `beforeNavigate`
 * never sees it and `guardUnsavedWork` cannot ask. This watches the entry instead. When it goes while the form is clean,
 * `leave` closes the form. When the form has work, the browser steps forward onto the entry again, the form stays as it
 * was and the person is told why. A form that starts after the entry has gone, because it loaded late, leaves too.
 */
export function guardHeldEntry(held: () => boolean, read: () => WorkState, leave: () => void) {
	let wasHeld = true;
	$effect(() => {
		if (held()) {
			wasHeld = true;
			return;
		}
		if (!wasHeld) return;
		wasHeld = false;
		const work = untrack(read);
		if (work === 'clean') return leave();
		history.go(1);
		if (work === 'saving') stillSaving();
		else onBlocked();
	});
}
