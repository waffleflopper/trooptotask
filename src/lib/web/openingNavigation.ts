import { onNavigate } from '$app/navigation';

let openedByHistory = false;

/**
 * A page that mounts does not know how it was opened: SvelteKit tells it only once the navigation has ended, and the
 * Calendar mounts after that, once its roster has streamed in. The layout calls this once, so the type of the latest
 * navigation that replaced the page is there when a page asks. A shallow one, such as Help or a search, keeps the page.
 */
export function trackOpeningNavigation() {
	onNavigate(({ type, shallow }) => {
		if (!shallow) openedByHistory = type === 'popstate';
	});
}

/** The latest navigation to a new page was browser Back or Forward, which put the scroll where the person left it. */
export function isOpenedByHistory() {
	return openedByHistory;
}
