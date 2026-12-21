import { beforeEach, describe, expect, it, vi } from 'vitest';

const navigation = vi.hoisted(() => ({
	before: [] as Array<(navigation: { type: string }) => void>,
	after: [] as Array<() => void>
}));

vi.mock('$app/navigation', () => ({
	onNavigate: (callback: (navigation: { type: string }) => void) => navigation.before.push(callback),
	afterNavigate: (callback: () => void) => navigation.after.push(callback)
}));

import { isOpenedByHistory, trackOpeningNavigation } from './openingNavigation';

const start = (type: string) => navigation.before.forEach((callback) => callback({ type }));
const end = () => navigation.after.forEach((callback) => callback());

describe('opening navigation', () => {
	beforeEach(() => {
		navigation.before = [];
		navigation.after = [];
		trackOpeningNavigation();
		start('link');
		end();
	});

	it('knows that Back or Forward is opening a page before the page exists', () => {
		start('popstate');

		expect(isOpenedByHistory()).toBe(true);
	});

	it('does not take a link for history', () => {
		start('link');

		expect(isOpenedByHistory()).toBe(false);
	});

	it('stops once the navigation has ended, so a later mount on the same page is not taken for it', () => {
		start('popstate');
		end();

		expect(isOpenedByHistory()).toBe(false);
	});
});
