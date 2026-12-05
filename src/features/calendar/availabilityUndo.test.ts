import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { availabilityUndoAction } from './availabilityUndo';
import type { AvailabilityEntry } from '$features/calendar/contracts';
import { availabilityStore } from '$features/calendar/stores/availability.svelte';
import { toastStore } from '$lib/stores/toast.svelte';

const entry = (id: string, overrides: Partial<AvailabilityEntry> = {}): AvailabilityEntry => ({
	id,
	personnelId: 'p1',
	statusTypeId: 'leave',
	startDate: '2026-11-10',
	endDate: '2026-11-12',
	note: null,
	...overrides
});

let current = true;
let undone = 0;
const scope = () => ({
	orgId: 'org1',
	isCurrent: () => current,
	onUndone: () => {
		undone += 1;
	}
});

const reply = (body: unknown, status = 200) => Response.json(body, { status });
const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const ids = () => availabilityStore.items.map((item) => item.id);

beforeEach(() => {
	current = true;
	undone = 0;
	fetchMock.mockReset();
	vi.stubGlobal('fetch', fetchMock);
	availabilityStore.load([entry('kept'), entry('added')], 'org1');
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('availabilityUndoAction', () => {
	it('takes back an add by sending only the wire fields of the added entry and drops it from the store', async () => {
		fetchMock.mockResolvedValueOnce(reply({ removedIds: ['added'], restored: [], changedIds: [] }));
		const success = vi.spyOn(toastStore, 'success');

		availabilityUndoAction({ remove: [{ ...entry('added'), note: 'Block leave' }] }, scope()).onClick();
		await vi.waitFor(() => expect(success).toHaveBeenCalledTimes(1));

		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toBe('/org/org1/api/availability/undo');
		expect(init.method).toBe('POST');
		expect(JSON.parse(String(init.body))).toEqual({
			remove: [
				{
					id: 'added',
					personnelId: 'p1',
					statusTypeId: 'leave',
					startDate: '2026-11-10',
					endDate: '2026-11-12',
					note: 'Block leave'
				}
			]
		});
		expect(ids()).toEqual(['kept']);
		expect(undone).toBe(1);
	});

	it('asks for a removal to be undone by naming the entries only, and shows the rows the server restored', async () => {
		availabilityStore.load([entry('kept')], 'org1');
		const serverCopy = entry('back', { endDate: '2026-11-14', note: 'Edited since the page loaded' });
		fetchMock.mockResolvedValueOnce(reply({ removedIds: [], restored: [serverCopy], changedIds: ['moved'] }));
		const success = vi.spyOn(toastStore, 'success');

		availabilityUndoAction(
			{ restore: [entry('back', { note: 'Old copy', statusTypeId: 'tdy' }), entry('moved')] },
			scope()
		).onClick();
		await vi.waitFor(() => expect(success).toHaveBeenCalledTimes(1));

		expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({
			restore: [
				{ id: 'back', personnelId: 'p1' },
				{ id: 'moved', personnelId: 'p1' }
			]
		});
		expect(availabilityStore.items).toEqual([entry('kept'), serverCopy]);
		expect(success.mock.calls[0][3]).toEqual(expect.any(String));
		expect(undone).toBe(1);
	});

	it.each([
		[
			'an entry without a Person',
			[{ id: 'back', statusTypeId: 'leave', startDate: '2026-11-10', endDate: '2026-11-12' }]
		],
		['a restored value that is not a list', 'back']
	])('refuses a reply with %s and leaves the store alone', async (_name, restored) => {
		fetchMock.mockResolvedValueOnce(reply({ removedIds: [], restored, changedIds: [] }));
		const error = vi.spyOn(toastStore, 'error');
		const success = vi.spyOn(toastStore, 'success');

		availabilityUndoAction({ restore: [entry('back')] }, scope()).onClick();
		await vi.waitFor(() => expect(error).toHaveBeenCalledTimes(1));

		expect(success).not.toHaveBeenCalled();
		expect(ids()).toEqual(['kept', 'added']);
	});

	it('leaves the store alone when the reply arrives after the page moved to another Organization', async () => {
		availabilityStore.load([entry('kept'), entry('added')], 'org2');
		fetchMock.mockResolvedValueOnce(reply({ removedIds: ['added'], restored: [], changedIds: [] }));
		const success = vi.spyOn(toastStore, 'success');

		availabilityUndoAction({ remove: [entry('added')] }, scope()).onClick();
		await vi.waitFor(() => expect(success).toHaveBeenCalledTimes(1));

		expect(ids()).toEqual(['kept', 'added']);
	});
});
