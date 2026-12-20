import { onNavigate } from '$app/navigation';
import { visibleUrl } from '$lib/utils/visibleUrl';

/**
 * Back returns to the height the page had, so the browser can restore the scroll position before
 * streamed data has filled the page again. `shell` is the element that takes the height.
 */
export function holdHeightOnBack(shell: () => HTMLElement | undefined) {
	const heights = new Map<string, number>();
	onNavigate(({ from, to, type, shallow }) => {
		const element = shell();
		// A shallow goto, such as Help or a search, keeps this page. Back to a shallow entry loads one.
		if (!element || (type === 'goto' && shallow)) return;
		element.style.removeProperty('--held-height');
		if (from) heights.set(visibleUrl().href, element.scrollHeight);
		const held = type === 'popstate' && to ? heights.get(to.url.href) : undefined;
		if (held) element.style.setProperty('--held-height', `${held}px`);
	});
}
