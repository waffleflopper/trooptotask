import { tick } from 'svelte';
import { onNavigate } from '$app/navigation';
import { page } from '$app/state';
import { visibleUrl } from '$lib/utils/visibleUrl';

/** The promises in a page's server data. They sit in plain objects, never in rows. */
function promisesIn(value: unknown): Promise<unknown>[] {
	if (value instanceof Promise) return [value];
	if (typeof value !== 'object' || value === null || Object.getPrototypeOf(value) !== Object.prototype) return [];
	return Object.values(value).flatMap(promisesIn);
}

/** Waits for everything the data streams in, including what a streamed result streams in turn. */
async function streamedIn(value: unknown): Promise<void> {
	await Promise.all(promisesIn(value).map((promise) => promise.then(streamedIn, () => {})));
}

/**
 * Back returns to the height the page had, so the browser can restore the scroll position before
 * streamed data has filled the page again. Once the data is in, the page takes its own height, or a page that
 * came back shorter would leave the reader in blank space. `shell` is the element that takes the height.
 */
export function holdHeightOnBack(shell: () => HTMLElement | undefined) {
	const heights = new Map<string, number>();
	let hold = $state.raw<{ element: HTMLElement; complete: Promise<void> }>();

	onNavigate(({ from, to, type, shallow, complete }) => {
		const element = shell();
		// A shallow goto, such as Help or a search, keeps this page. Back to a shallow entry loads one.
		if (!element || (type === 'goto' && shallow)) return;
		hold = undefined;
		element.style.removeProperty('--held-height');
		if (from) heights.set(visibleUrl().href, element.scrollHeight);
		const height = type === 'popstate' && to ? heights.get(to.url.href) : undefined;
		if (!height) return;
		element.style.setProperty('--held-height', `${height}px`);
		hold = { element, complete };
	});

	// A refresh replaces the page's data while it loads, so the wait starts again on the new data.
	$effect(() => {
		const { data } = page;
		if (!hold) return;
		const { element, complete } = hold;
		let current = true;
		void filled(complete, data).then(() => {
			if (current) element.style.removeProperty('--held-height');
		});
		return () => (current = false);
	});
}

async function filled(complete: Promise<void>, data: unknown): Promise<void> {
	await Promise.allSettled([complete]);
	await streamedIn(data);
	await tick();
}
