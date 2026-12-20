import type { OnNavigate } from '$app/navigation';
import { describe, expect, it, vi } from 'vitest';
import { holdHeightOnBack } from './holdHeightOnBack';

let navigate: (navigation: OnNavigate) => void;
let address: URL;
vi.mock('$app/navigation', () => ({
	onNavigate: (callback: typeof navigate) => (navigate = callback)
}));
vi.mock('$lib/utils/visibleUrl', () => ({ visibleUrl: () => address }));

const url = (path: string) => new URL(path, 'https://example.test');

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
	holdHeightOnBack(() => element as unknown as HTMLElement);
	return (type: 'link' | 'popstate' | 'goto', from: string, to: string, height: number, shallow = false) => {
		content = height;
		address = url(from);
		navigate({ type, shallow, from: { url: url(from) }, to: { url: url(to) } } as unknown as OnNavigate);
		return style.get('--held-height');
	};
}

describe('holdHeightOnBack', () => {
	it('holds the height a page had when Back returns to it, then releases it', () => {
		const go = shell();

		expect(go('link', '/history', '/record', 3000)).toBeUndefined();
		expect(go('popstate', '/record', '/history', 900)).toBe('3000px');
		expect(go('link', '/history', '/settings', 3000)).toBeUndefined();
	});

	it('holds the height under the address shown, not the page that was loaded', () => {
		const go = shell();
		go('goto', '/people', '/people?q=a', 3000, true);

		// A search writes `?q=` without loading, so the navigation still names `/people`.
		address = url('/people?q=a');
		navigate({
			type: 'link',
			shallow: false,
			from: { url: url('/people') },
			to: { url: url('/record') }
		} as OnNavigate);

		// Back to a shallow entry is a shallow navigation that loads the page.
		expect(go('popstate', '/record', '/people?q=a', 900, true)).toBe('3000px');
	});

	it('keeps the held height while a shallow address opens on the same page', () => {
		const go = shell();
		go('link', '/history', '/record', 3000);
		go('popstate', '/record', '/history', 900);

		expect(go('goto', '/history', '/history?help=open', 900, true)).toBe('3000px');
	});

	it('saves the height a short page has, not the height it was held at', () => {
		const go = shell();
		go('link', '/history', '/record', 3000);
		go('popstate', '/record', '/history', 900);
		go('link', '/history', '/settings', 900);

		expect(go('popstate', '/settings', '/history', 900)).toBe('900px');
	});
});
