import { onNavigate } from '$app/navigation';

/**
 * Call once from the root layout. On a phone the document scrolls, and Back restores the position before
 * streamed sections arrive.
 */
export function holdHeightOnBack() {
	const heights = new Map<string, number>();
	onNavigate(({ from, to, type }) => {
		if (from) heights.set(from.url.href, document.body.scrollHeight);
		const held = type === 'popstate' && to ? heights.get(to.url.href) : undefined;
		if (held) document.body.style.setProperty('--held-height', `${held}px`);
		else document.body.style.removeProperty('--held-height');
	});
}
