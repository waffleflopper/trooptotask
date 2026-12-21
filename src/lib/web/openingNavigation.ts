import { onNavigate } from '$app/navigation';

let openedByHistory = false;

/**
 * A page that mounts does not know how it was opened: SvelteKit tells it only once the navigation has ended, and the
 * Calendar mounts after that, once its roster has streamed in. The layout calls this once, so the kind of navigation
 * that last brought the person to a page is there when the page asks.
 *
 * A navigation that leaves the person on the same page keeps the answer. That is a shallow `goto`, such as an editor or
 * Help, and a shallow `popstate` that does not change the page. Back from another page to an entry that a shallow `goto`
 * made is a `popstate` too, and it brings the person back like any other Back.
 */
export function trackOpeningNavigation() {
	onNavigate(({ type, shallow, from, to }) => {
		const samePage = from?.url.href === to?.url.href;
		if (shallow && (type === 'goto' || samePage)) return;
		openedByHistory = type === 'popstate';
	});
}

/** The latest navigation that brought the person to a page was browser Back or Forward, which restored the scroll. */
export function isOpenedByHistory() {
	return openedByHistory;
}
