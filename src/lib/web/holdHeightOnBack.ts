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
 * Call the returned function when the page's data is replaced, as a refresh does, to wait for the new data.
 */
export function holdHeightOnBack(shell: () => HTMLElement | undefined) {
	const heights = new Map<string, number>();
	let hold: { element: HTMLElement; complete: Promise<void> } | undefined;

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
		void releaseWhenFilled();
	});

	async function releaseWhenFilled(): Promise<void> {
		if (!hold) return;
		// A new object for each wait, so an earlier wait that ends later leaves the height alone.
		const wait = (hold = { ...hold });
		await Promise.allSettled([wait.complete]);
		await streamedIn(page.data);
		await tick();
		if (hold === wait) wait.element.style.removeProperty('--held-height');
	}

	return releaseWhenFilled;
}
