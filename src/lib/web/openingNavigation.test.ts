import { beforeEach, describe, expect, it, vi } from 'vitest';

const navigation = vi.hoisted(() => ({
	callbacks: [] as Array<(navigation: { type: string; shallow: boolean }) => void>
}));

vi.mock('$app/navigation', () => ({
	onNavigate: (callback: (navigation: { type: string; shallow: boolean }) => void) =>
		navigation.callbacks.push(callback)
}));

import { isOpenedByHistory, trackOpeningNavigation } from './openingNavigation';

const start = (type: string, shallow = false) =>
	navigation.callbacks.forEach((callback) => callback({ type, shallow }));

describe('opening navigation', () => {
	beforeEach(() => {
		navigation.callbacks = [];
		trackOpeningNavigation();
		start('link');
	});

	it('knows that Back or Forward opened the page, also when the page asks after the navigation ended', () => {
		start('popstate');

		expect(isOpenedByHistory()).toBe(true);
	});

	it('does not take a link for history', () => {
		start('popstate');
		start('link');

		expect(isOpenedByHistory()).toBe(false);
	});

	it('leaves the answer alone for a shallow navigation, which keeps the page', () => {
		start('popstate');
		start('goto', true);

		expect(isOpenedByHistory()).toBe(true);
	});
});
