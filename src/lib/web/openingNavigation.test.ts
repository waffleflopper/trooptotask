import { beforeEach, describe, expect, it, vi } from 'vitest';

type Started = { type: string; shallow: boolean; from: { url: URL }; to: { url: URL } };

const navigation = vi.hoisted(() => ({ callbacks: [] as Array<(navigation: Started) => void> }));

vi.mock('$app/navigation', () => ({
	onNavigate: (callback: (navigation: Started) => void) => navigation.callbacks.push(callback)
}));

import { isOpenedByHistory, trackOpeningNavigation } from './openingNavigation';

const calendar = new URL('https://example.test/org/1/calendar');
const personnel = new URL('https://example.test/org/1/personnel');

const start = (type: string, shallow: boolean, samePage: boolean) =>
	navigation.callbacks.forEach((callback) =>
		callback({ type, shallow, from: { url: calendar }, to: { url: samePage ? calendar : personnel } })
	);

describe('opening navigation', () => {
	beforeEach(() => {
		navigation.callbacks = [];
		trackOpeningNavigation();
	});

	// Each row is the navigation SvelteKit reports, and what it leaves for a page that mounts later: the answer it
	// brings (`true` when browser Back or Forward opened the page), or `kept` when the person stays on the page.
	// SvelteKit reports no navigation at all for Back or Forward inside one page, such as Back that closes an editor.
	const cases: Array<[type: string, shallow: boolean, samePage: boolean, leaves: boolean | 'kept']> = [
		['link', false, true, false],
		['link', false, false, false],
		['link', true, true, 'kept'],
		['link', true, false, false],
		['goto', false, true, false],
		['goto', false, false, false],
		['goto', true, true, 'kept'],
		['goto', true, false, 'kept'],
		['form', false, true, false],
		['form', false, false, false],
		['form', true, true, 'kept'],
		['form', true, false, false],
		['popstate', false, true, true],
		['popstate', false, false, true],
		['popstate', true, true, 'kept'],
		// Back from another page to an entry that a shallow goto made, such as the Calendar with an editor open.
		['popstate', true, false, true]
	];

	for (const [type, shallow, samePage, leaves] of cases) {
		const name = `${type}, ${shallow ? 'shallow' : 'not shallow'}, ${samePage ? 'same page' : 'another page'}`;
		for (const before of [false, true]) {
			it(`${name}, after ${before ? 'history' : 'a fresh opening'}`, () => {
				start(before ? 'popstate' : 'link', false, false);

				start(type, shallow, samePage);

				expect(isOpenedByHistory()).toBe(leaves === 'kept' ? before : leaves);
			});
		}
	}

	it('knows that Back reached a Calendar entry that an editor made, after a link left it', () => {
		start('link', false, false);
		start('goto', true, true);
		start('link', false, false);
		start('popstate', true, false);

		expect(isOpenedByHistory()).toBe(true);

		start('link', false, false);

		expect(isOpenedByHistory()).toBe(false);
	});
});
