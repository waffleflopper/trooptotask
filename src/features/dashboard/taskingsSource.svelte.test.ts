import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DashboardTaskings } from './contracts';
import { DashboardTaskingsSource } from './taskingsSource.svelte';

const projection = (total: number): DashboardTaskings => ({
	attention: { rows: [], total, onTrack: [] },
	forecast: { events: [], suspenses: [] }
});
const fetchMock = vi.fn();

function deferredFetch() {
	let respond!: (body: DashboardTaskings | null) => void;
	fetchMock.mockImplementationOnce(
		() => new Promise<Response>((resolve) => (respond = (b) => resolve(new Response(JSON.stringify(b)))))
	);
	return { respond: (body: DashboardTaskings | null) => respond(body) };
}

beforeEach(() => {
	fetchMock.mockReset();
	vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('DashboardTaskingsSource', () => {
	it('answers pending for another Organization rather than showing the old rows', () => {
		const source = new DashboardTaskingsSource();
		source.track(projection(2), 'org-1');

		expect(source.stateFor('org-2')).toEqual({ status: 'pending' });
	});

	it('ignores a load that settles after the page followed a newer one', async () => {
		const source = new DashboardTaskingsSource();
		let settleOld!: (value: DashboardTaskings) => void;
		source.track(new Promise<DashboardTaskings>((resolve) => (settleOld = resolve)), 'org-1');
		source.track(projection(5), 'org-2');

		settleOld(projection(1));
		await Promise.resolve();

		expect(source.stateFor('org-1')).toEqual({ status: 'pending' });
		expect(source.stateFor('org-2')).toEqual({ status: 'ready', ...projection(5) });
	});

	describe('refresh', () => {
		it('drops a reread that lands after the viewer left the Organization', async () => {
			const source = new DashboardTaskingsSource();
			source.track(projection(2), 'org-1');
			const read = deferredFetch();
			let here = true;
			const refreshing = source.refresh('org-1', '2026-10-25', () => here);

			here = false;
			read.respond(projection(9));
			await refreshing;

			expect(source.stateFor('org-1')).toEqual({ status: 'ready', ...projection(2) });
		});
	});
});
