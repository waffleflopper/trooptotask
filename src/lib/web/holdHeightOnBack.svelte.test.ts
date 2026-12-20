// @vitest-environment happy-dom
import type { OnNavigate } from '$app/navigation';
import { flushSync } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { holdHeightOnBack } from './holdHeightOnBack.svelte';

let navigate: (navigation: OnNavigate) => void;
let address: URL;
let pageData = $state.raw<Record<string, unknown>>({});
let stop: () => void;
vi.mock('$app/navigation', () => ({
	onNavigate: (callback: typeof navigate) => (navigate = callback)
}));
vi.mock('$app/state', () => ({
	page: {
		get data() {
			return pageData;
		}
	}
}));
vi.mock('$lib/utils/visibleUrl', () => ({ visibleUrl: () => address }));

const url = (path: string) => new URL(path, 'https://example.test');
const settled = () => new Promise((resolve) => setTimeout(resolve));

function shell() {
	const style = new Map<string, string>();
	let content = 0;
	const element = {
		// The held height is a minimum, so it is part of the measured height until it is removed.
		get scrollHeight() {
			return Math.max(content, parseInt(style.get('--held-height') ?? '0'));
		},
		style: {
			setProperty: (name: string, value: string) => style.set(name, value),
			removeProperty: (name: string) => style.delete(name)
		}
	};
	stop = $effect.root(() => holdHeightOnBack(() => element as unknown as HTMLElement));
	const held = () => style.get('--held-height');
	const go = (
		type: 'link' | 'popstate' | 'goto',
		from: string,
		to: string,
		height: number,
		{ shallow = false, complete = Promise.resolve() } = {}
	) => {
		content = height;
		address = url(from);
		navigate({ type, shallow, complete, from: { url: url(from) }, to: { url: url(to) } } as unknown as OnNavigate);
		flushSync();
		return held();
	};
	return { go, held };
}

afterEach(() => stop());

describe('holdHeightOnBack', () => {
	it('holds the height a page had when Back returns to it, then releases it', () => {
		const { go } = shell();

		expect(go('link', '/history', '/record', 3000)).toBeUndefined();
		expect(go('popstate', '/record', '/history', 900)).toBe('3000px');
		expect(go('link', '/history', '/settings', 3000)).toBeUndefined();
	});

	it('releases the height once the page has loaded and its streamed data is in', async () => {
		const { go, held } = shell();
		const load = Promise.withResolvers<void>();
		const signals = Promise.withResolvers<void>();
		pageData = { roster: { people: [], signals: signals.promise } };
		go('link', '/history', '/record', 3000);
		go('popstate', '/record', '/history', 900, { complete: load.promise });

		await settled();
		expect(held()).toBe('3000px');

		load.resolve();
		await settled();
		expect(held()).toBe('3000px');

		signals.reject(new Error('signals failed'));
		await settled();
		expect(held()).toBeUndefined();
	});

	it('waits for data that a streamed result streams in', async () => {
		const { go, held } = shell();
		const records = Promise.withResolvers<unknown[]>();
		pageData = { workspace: Promise.resolve({ types: [], hydration: { records: records.promise } }) };
		go('link', '/training', '/dashboard', 3000);
		go('popstate', '/dashboard', '/training', 900);

		await settled();
		expect(held()).toBe('3000px');

		records.resolve([]);
		await settled();
		expect(held()).toBeUndefined();
	});

	it('follows the data a refresh puts in while the page loads', async () => {
		const { go, held } = shell();
		const abandoned = Promise.withResolvers<unknown[]>();
		const refreshed = Promise.withResolvers<unknown[]>();
		pageData = { records: abandoned.promise };
		go('link', '/training', '/dashboard', 3000);
		go('popstate', '/dashboard', '/training', 900);

		pageData = { records: refreshed.promise };
		flushSync();
		abandoned.resolve([]);
		await settled();
		expect(held()).toBe('3000px');

		refreshed.resolve([]);
		await settled();
		expect(held()).toBeUndefined();
	});

	it('releases the height when refreshed data is in, even if the abandoned data never arrives', async () => {
		const { go, held } = shell();
		pageData = { records: new Promise(() => {}) };
		go('link', '/training', '/dashboard', 3000);
		go('popstate', '/dashboard', '/training', 900);

		pageData = { records: Promise.resolve([]) };
		flushSync();
		await settled();
		expect(held()).toBeUndefined();
	});

	it('leaves a newer hold alone when an older page finishes late', async () => {
		const { go, held } = shell();
		const older = Promise.withResolvers<void>();
		pageData = {};
		go('link', '/a', '/b', 3000);
		go('link', '/b', '/c', 2000);
		go('popstate', '/c', '/b', 900, { complete: older.promise });
		go('popstate', '/b', '/a', 900, { complete: new Promise(() => {}) });

		older.resolve();
		await settled();
		expect(held()).toBe('3000px');
	});

	it('holds the height under the address shown, not the page that was loaded', () => {
		const { go } = shell();
		go('goto', '/people', '/people?q=a', 3000, { shallow: true });

		// A search writes `?q=` without loading, so the navigation still names `/people`.
		address = url('/people?q=a');
		navigate({
			type: 'link',
			shallow: false,
			complete: Promise.resolve(),
			from: { url: url('/people') },
			to: { url: url('/record') }
		} as OnNavigate);

		// Back to a shallow entry is a shallow navigation that loads the page.
		expect(go('popstate', '/record', '/people?q=a', 900, { shallow: true })).toBe('3000px');
	});

	it('keeps the held height while a shallow address opens on the same page', () => {
		const { go } = shell();
		go('link', '/history', '/record', 3000);
		go('popstate', '/record', '/history', 900);

		expect(go('goto', '/history', '/history?help=open', 900, { shallow: true })).toBe('3000px');
	});

	it('saves the height a short page has, not the height it was held at', () => {
		const { go } = shell();
		go('link', '/history', '/record', 3000);
		go('popstate', '/record', '/history', 900);
		go('link', '/history', '/settings', 900);

		expect(go('popstate', '/settings', '/history', 900)).toBe('900px');
	});
});
