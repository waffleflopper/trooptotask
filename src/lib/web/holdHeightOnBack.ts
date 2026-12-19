import { onNavigate } from '$app/navigation';

/**
 * Call once from the root layout. On a phone the document scrolls, and Back restores the position before
 * streamed sections arrive. The page keeps the height it had until the next navigation.
 */
export function holdHeightOnBack(phone: { readonly current: boolean }) {
	const heights = new Map<string, number>();
	onNavigate(({ from, to, type }) => {
		if (from) heights.set(from.url.href, document.body.scrollHeight);
		const held = phone.current && type === 'popstate' && to ? heights.get(to.url.href) : undefined;
		document.body.style.minHeight = held ? `${held}px` : '';
	});
}
