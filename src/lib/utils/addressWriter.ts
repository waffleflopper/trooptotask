import { onMount } from 'svelte';
import { goto } from '$app/navigation';
import { page } from '$app/state';
import { visibleUrl } from './visibleUrl';

type PageState = typeof page.state;

export interface AddressWrite {
	url?: (url: URL) => void;
	state?: PageState;
	push?: boolean;
}

/**
 * Changes the address bar and `page.state` without loading anything, and leaves scroll and focus alone. It is a shallow
 * `goto`, so navigation hooks see it with `navigation.shallow` set, and it supersedes an `invalidate()` that is still
 * loading: await the write before invalidating. A replace that changes neither the URL nor the state does nothing.
 */
export function writeAddress({ url: edit, state = page.state, push = false }: AddressWrite = {}): Promise<void> {
	const shown = visibleUrl();
	const url = new URL(shown.href);
	edit?.(url);
	if (!push && state === page.state && url.href === shown.href) return Promise.resolve();
	return goto(`${url.pathname}${url.search}${url.hash}`, { shallow: true, replace: !push, state });
}

/**
 * Reads a one-time request such as `?addTasking` from the shown address and removes it once the page mounts, so Back,
 * Forward and reload never repeat it. Call it while a component initializes. It reads the shown address rather than
 * `page.url` because Forward onto the entry reloads the URL the page first loaded with, which still holds the request.
 */
export function takeOneTimeParam(name: string): string | null {
	const value = visibleUrl().searchParams.get(name);
	onMount(() => void writeAddress({ url: (url) => url.searchParams.delete(name) }));
	return value;
}

export class LatestAddressWriter {
	#next: AddressWrite | null = null;
	#run: Promise<void> | null = null;

	get writing(): boolean {
		return this.#run !== null;
	}

	write(change: AddressWrite): Promise<void> {
		this.#next = change;
		this.#run ??= this.#drain();
		return this.#run;
	}

	async #drain(): Promise<void> {
		const { pathname } = visibleUrl();
		try {
			while (this.#next && visibleUrl().pathname === pathname) {
				const change = this.#next;
				this.#next = null;
				await writeAddress(change);
			}
		} finally {
			this.#next = null;
			this.#run = null;
		}
	}
}
