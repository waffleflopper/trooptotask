import { describe, it, expect, beforeEach, vi } from 'vitest';
import { reconcileAvailability, saveAvailabilityChange, type AvailabilitySaveScope } from './availabilitySave';
import type { AvailabilityEntry } from '$features/calendar/contracts';
import type { RereadResult } from '$features/calendar/contexts/CalendarRangeCoordinator.svelte';
import { availabilityStore } from '$features/calendar/stores/availability.svelte';
import type { AvailabilityChange } from '$features/calendar/utils/availabilityMutation';
import { buildRequestError } from '$lib/stores/core';
import { settles } from '$lib/test-support/settles';
import { toastStore } from '$lib/stores/toast.svelte';

vi.mock('$features/calendar/stores/availability.svelte', () => ({
	availabilityStore: {
		items: [],
		orgId: '',
		loading: false,
		load: vi.fn(),
		add: vi.fn(),
		updateOrThrow: vi.fn(),
		removeBool: vi.fn(),
		beginRead: () => ({ reconcile: (snapshot: unknown[]) => snapshot, close: () => {} })
	}
}));
vi.mock('$features/calendar/stores/statusTypes.svelte', () => ({
	statusTypesStore: { items: [], loading: false, load: vi.fn() }
}));

let current = true;
const reread = vi.fn<AvailabilitySaveScope['reread']>();
const scope: AvailabilitySaveScope = { orgId: 'org1', isCurrent: () => current, reread };
const save = (change: AvailabilityChange) => saveAvailabilityChange(change, scope);
const day = (date: string) => ({ availability: { rangeStart: date, rangeEnd: date } });

function storeHolds(entries: AvailabilityEntry[]) {
	Object.assign(availabilityStore, { items: entries });
}

function readsAs(entries: AvailabilityEntry[]) {
	return async (): Promise<RereadResult> => {
		storeHolds(entries);
		return 'read';
	};
}

function held<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((settle) => (resolve = settle));
	return { promise, resolve };
}

beforeEach(() => {
	current = true;
	storeHolds([]);
	reread.mockReset();
	vi.mocked(availabilityStore.load).mockReset();
	vi.mocked(availabilityStore.add).mockReset();
	vi.mocked(availabilityStore.updateOrThrow).mockReset();
	vi.mocked(availabilityStore.removeBool).mockReset();
	vi.restoreAllMocks();
});

describe('saveAvailabilityChange', () => {
	const record = {
		personnelId: 'p1',
		statusTypeId: 'leave',
		startDate: '2026-04-07',
		endDate: '2026-04-08',
		note: null as string | null
	};

	it('reports a create as saved when its reply is lost but the re-read holds the new row', async () => {
		vi.mocked(availabilityStore.add).mockRejectedValueOnce(new Error('POST availability failed'));
		reread.mockImplementationOnce(readsAs([{ id: 'saved-1', ...record }]));

		expect(await save({ kind: 'create', record })).toBe('saved');
		expect(reread).toHaveBeenCalledExactlyOnceWith(day('2026-04-07'));
	});

	it('reports a refused create as not saved when the re-read lacks it', async () => {
		vi.mocked(availabilityStore.add).mockRejectedValueOnce(new Error('POST availability failed'));
		reread.mockImplementationOnce(readsAs([]));

		expect(await save({ kind: 'create', record })).toBe('not-saved');
	});

	it('reports the write as unconfirmed when the re-read fails too', async () => {
		vi.mocked(availabilityStore.removeBool).mockResolvedValueOnce(false);
		reread.mockResolvedValueOnce('failed');

		expect(await save({ kind: 'remove', entry: { id: 'e1', ...record } })).toBe('unconfirmed');
	});

	const edit = {
		kind: 'update',
		entry: { id: 'entry-1', ...record },
		changes: { statusTypeId: 'leave', startDate: '2026-04-07', endDate: '2026-04-10', note: 'Block leave' }
	} as const;
	const edited = { id: 'entry-1', ...record, endDate: '2026-04-10', note: 'Block leave' };

	it('saves an edit as one update of the same entry and announces it only once the update lands', async () => {
		const success = vi.spyOn(toastStore, 'success');
		const update = held<boolean>();
		vi.mocked(availabilityStore.updateOrThrow).mockReturnValueOnce(update.promise);
		const pending = save(edit);

		expect(await settles(pending)).toBe(false);
		expect(success).not.toHaveBeenCalled();

		update.resolve(true);

		expect(await pending).toBe('saved');
		expect(success).toHaveBeenCalledTimes(1);
		expect(vi.mocked(availabilityStore.updateOrThrow).mock.calls).toEqual([['entry-1', edit.changes]]);
		expect(availabilityStore.add).not.toHaveBeenCalled();
		expect(availabilityStore.removeBool).not.toHaveBeenCalled();
	});

	it('offers Undo for ten seconds on a confirmed create and a confirmed removal, but not on an edit', async () => {
		const success = vi.spyOn(toastStore, 'success');
		const undo = { label: 'Undo', onClick: expect.any(Function) };
		vi.mocked(availabilityStore.add).mockResolvedValueOnce({ id: 'saved-1', ...record });
		vi.mocked(availabilityStore.removeBool).mockResolvedValueOnce(true);
		vi.mocked(availabilityStore.updateOrThrow).mockResolvedValueOnce(true);

		expect(await save({ kind: 'create', record })).toBe('saved');
		expect(await save({ kind: 'remove', entry: { id: 'entry-1', ...record } })).toBe('saved');
		expect(await save(edit)).toBe('saved');

		expect(success.mock.calls.map(([, duration, action]) => [duration, action])).toEqual([
			[10000, undo],
			[10000, undo],
			[5000, undefined]
		]);
	});

	it('offers no Undo for a create that was only confirmed by the re-read', async () => {
		const success = vi.spyOn(toastStore, 'success');
		vi.mocked(availabilityStore.add).mockRejectedValueOnce(new Error('POST availability failed'));
		reread.mockImplementationOnce(readsAs([{ id: 'saved-1', ...record }]));

		expect(await save({ kind: 'create', record })).toBe('saved');
		expect(success.mock.calls.map(([, duration, action]) => [duration, action])).toEqual([[5000, undefined]]);
	});

	it("recognizes a lost edit reply by the entry's own ID, not a look-alike, without writing again", async () => {
		const success = vi.spyOn(toastStore, 'success');
		const error = vi.spyOn(toastStore, 'error');
		const lookAlike = { ...edited, id: 'other-entry' };
		vi.mocked(availabilityStore.updateOrThrow).mockRejectedValue(new Error('PUT availability failed'));
		const unchanged = held<RereadResult>();
		reread.mockReturnValueOnce(unchanged.promise);
		const refused = save(edit);

		await vi.waitFor(() => expect(reread).toHaveBeenCalledExactlyOnceWith(day('2026-04-07')));
		expect(await settles(refused)).toBe(false);
		expect(error).not.toHaveBeenCalled();

		storeHolds([{ id: 'entry-1', ...record }, lookAlike]);
		unchanged.resolve('read');

		expect(await refused).toBe('not-saved');
		expect(error).toHaveBeenCalledTimes(1);
		expect(success).not.toHaveBeenCalled();
		expect(availabilityStore.updateOrThrow).toHaveBeenCalledTimes(1);

		reread.mockImplementationOnce(readsAs([edited, lookAlike]));
		expect(await save(edit)).toBe('saved');
		expect(success).toHaveBeenCalledTimes(1);
		expect(error).toHaveBeenCalledTimes(1);
		expect(vi.mocked(availabilityStore.updateOrThrow).mock.calls).toEqual([
			['entry-1', edit.changes],
			['entry-1', edit.changes]
		]);
		expect(availabilityStore.add).not.toHaveBeenCalled();
		expect(availabilityStore.removeBool).not.toHaveBeenCalled();
	});

	it.each([
		['edit', edit],
		['removal', { kind: 'remove', entry: { id: 'entry-1', ...record } }]
	] as const)('reports a refused %s once the re-read finds the saved row unchanged', async (_, change) => {
		const success = vi.spyOn(toastStore, 'success');
		const error = vi.spyOn(toastStore, 'error');
		vi.mocked(availabilityStore.updateOrThrow).mockResolvedValueOnce(false);
		vi.mocked(availabilityStore.removeBool).mockResolvedValueOnce(false);
		const read = held<RereadResult>();
		reread.mockReturnValueOnce(read.promise);
		const pending = save(change);

		await vi.waitFor(() => expect(reread).toHaveBeenCalledExactlyOnceWith(day('2026-04-07')));
		expect(await settles(pending)).toBe(false);
		expect(error).not.toHaveBeenCalled();

		storeHolds([{ id: 'entry-1', ...record }]);
		read.resolve('read');

		expect(await pending).toBe('not-saved');
		expect(error).toHaveBeenCalledTimes(1);
		expect(success).not.toHaveBeenCalled();
		expect(
			vi.mocked(availabilityStore.updateOrThrow).mock.calls.length +
				vi.mocked(availabilityStore.removeBool).mock.calls.length
		).toBe(1);
		expect(availabilityStore.add).not.toHaveBeenCalled();
	});

	it('reports a refused edit with the server reason at once, without a re-read, and keeps it retryable', async () => {
		const success = vi.spyOn(toastStore, 'success');
		const error = vi.spyOn(toastStore, 'error');
		vi.mocked(availabilityStore.updateOrThrow).mockRejectedValueOnce(
			await buildRequestError(
				Response.json({ message: 'This status type was deleted.' }, { status: 404 }),
				'PUT',
				'availability'
			)
		);

		expect(await save(edit)).toBe('not-saved');
		expect(error.mock.calls).toEqual([['This status type was deleted.']]);
		expect(reread).not.toHaveBeenCalled();
		expect(success).not.toHaveBeenCalled();

		vi.mocked(availabilityStore.updateOrThrow).mockResolvedValueOnce(true);
		expect(await save(edit)).toBe('saved');
	});

	it('re-reads after a server failure on an edit and keeps the generic message', async () => {
		const error = vi.spyOn(toastStore, 'error');
		vi.mocked(availabilityStore.updateOrThrow).mockRejectedValueOnce(
			await buildRequestError(Response.json({ message: 'relation missing' }, { status: 500 }), 'PUT', 'availability')
		);
		reread.mockImplementationOnce(readsAs([{ id: 'entry-1', ...record }]));

		expect(await save(edit)).toBe('not-saved');
		expect(reread).toHaveBeenCalledExactlyOnceWith(day('2026-04-07'));
		expect(error.mock.calls).toEqual([['Could not save status. Try again.']]);
	});

	it('stays silent when the Organization changes while a lost reply is being checked', async () => {
		const success = vi.spyOn(toastStore, 'success');
		const error = vi.spyOn(toastStore, 'error');
		const read = held<RereadResult>();
		vi.mocked(availabilityStore.add).mockRejectedValueOnce(new Error('POST availability failed'));
		reread.mockReturnValueOnce(read.promise);
		const pending = save({ kind: 'create', record });
		await vi.waitFor(() => expect(reread).toHaveBeenCalled());

		current = false;
		storeHolds([{ id: 'saved-1', ...record }]);
		read.resolve('read');

		expect(await pending).toBe('stale');
		expect(success).not.toHaveBeenCalled();
		expect(error).not.toHaveBeenCalled();
	});

	it('does not report an old Organization edit as saved after navigation', async () => {
		const success = vi.spyOn(toastStore, 'success');
		let resolveUpdate!: (saved: boolean) => void;
		vi.mocked(availabilityStore.updateOrThrow).mockImplementation(
			() => new Promise((resolve) => (resolveUpdate = resolve))
		);
		const pending = save({
			kind: 'update',
			entry: { id: 'entry-1', ...record },
			changes: { statusTypeId: 'leave', startDate: '2026-04-07', endDate: '2026-04-07', note: null }
		});
		current = false;
		resolveUpdate(true);

		expect(await pending).toBe('stale');
		expect(success).not.toHaveBeenCalled();
	});
});

describe('reconcileAvailability', () => {
	const entryOn = (id: string, date: string): AvailabilityEntry => ({
		id,
		personnelId: 'p1',
		statusTypeId: 'leave',
		startDate: date,
		endDate: date,
		note: null
	});

	it('reads both the clicked date and the replacement date and returns the entries on them', async () => {
		const saved = entryOn('saved-2', '2026-04-09');
		reread.mockImplementation(readsAs([saved, entryOn('elsewhere', '2026-04-20')]));

		expect(await reconcileAvailability(['2026-04-07', '2026-04-09', '2026-04-07'], scope)).toEqual([saved]);
		expect(reread.mock.calls).toEqual([[day('2026-04-07')], [day('2026-04-09')]]);
	});

	it('reads nothing for an old Organization after navigation', async () => {
		current = false;

		expect(await reconcileAvailability(['2026-04-07'], scope)).toBeNull();
		expect(reread).not.toHaveBeenCalled();
	});

	it.each(['read', 'failed'] as const)('drops a late %s after the caller moves on', async (result) => {
		const read = held<RereadResult>();
		reread.mockReturnValueOnce(read.promise);
		const pending = reconcileAvailability(['2026-04-07'], scope);
		current = false;
		read.resolve(result);

		expect(await pending).toBeNull();
	});

	it('drops a reread its reader abandoned', async () => {
		reread.mockResolvedValueOnce('abandoned');

		expect(await reconcileAvailability(['2026-04-07'], scope)).toBeNull();
	});

	it('reports a failed reread while the caller is still current', async () => {
		reread.mockResolvedValueOnce('failed');

		await expect(reconcileAvailability(['2026-04-07'], scope)).rejects.toThrow();
	});
});
