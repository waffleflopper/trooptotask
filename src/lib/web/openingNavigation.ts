import { afterNavigate, onNavigate } from '$app/navigation';

let openedByHistory = false;

/**
 * A page that mounts does not yet know how it was opened: SvelteKit tells it only once it is in place, and a page
 * that wants to leave the scroll alone after Back must decide as it mounts. The layout calls this once, so the
 * type of each navigation is known before the page it opens exists. The answer lasts until that navigation ends.
 */
export function trackOpeningNavigation() {
	onNavigate(({ type }) => (openedByHistory = type === 'popstate'));
	afterNavigate(() => (openedByHistory = false));
}

/** Browser Back or Forward is opening the page that asks, and has put its scroll where the person left it. */
export function isOpenedByHistory() {
	return openedByHistory;
}
