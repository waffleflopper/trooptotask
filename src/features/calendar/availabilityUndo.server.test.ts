import { describe, expect, it, vi } from 'vitest';
import { groupCoverageForTest } from '$lib/access/test-support/groupCoverage';
import { createWritePortsContext } from './calendarPersistence.test-support.server';
import { undoAvailabilityChange } from './availabilityUndo.server';

const PERSON_A = '00000000-0000-4000-8000-000000000010';
const PERSON_B = '00000000-0000-4000-8000-000000000011';
const LEAVE = '00000000-0000-4000-8000-000000000012';
const ENTRY_1 = '00000000-0000-4000-8000-000000000021';
const ENTRY_2 = '00000000-0000-4000-8000-000000000022';

const entry = (id: string, overrides: Partial<Record<string, unknown>> = {}) => ({
	id,
	personnelId: PERSON_A,
	statusTypeId: LEAVE,
	startDate: '2026-11-10',
	endDate: '2026-11-12',
	note: null,
	...overrides
});
const row = (id: string, overrides: Partial<Record<string, unknown>> = {}) => ({
	id,
	organization_id: 'test-org',
	personnel_id: PERSON_A,
	status_type_id: LEAVE,
	start_date: '2026-11-10',
	end_date: '2026-11-12',
	note: null,
	...overrides
});

function context(options?: Parameters<typeof createWritePortsContext>[0]) {
	const ctx = createWritePortsContext(options);
	ctx.store.seed('personnel', [
		{ id: PERSON_A, organization_id: 'test-org', group_id: 'group-a' },
		{ id: PERSON_B, organization_id: 'test-org', group_id: 'group-b' }
	]);
	return ctx;
}

// Which rows an undo may delete or restore is Postgres's call (availabilityRemovalPersistence and
// calendarAvailabilityPersistence contract tests). These cover what the use case does with the answers.
describe('undoAvailabilityChange: what the database reports', () => {
	const claim = (id: string, personnelId = PERSON_A) => ({ id, personnelId });
	const restoredEntry = (id: string) => ({
		id,
		personnelId: PERSON_A,
		statusTypeId: LEAVE,
		startDate: '2026-11-10',
		endDate: '2026-11-12',
		note: null
	});

	it('hands the adds to be taken back to the database and reports what it removed', async () => {
		const ctx = context();
		const deleteUnchanged = vi.spyOn(ctx.calendarAvailability, 'deleteUnchanged').mockResolvedValue([ENTRY_1]);
		const restoreRemoved = vi.spyOn(ctx.calendarAvailability, 'restoreRemoved');

		const result = await undoAvailabilityChange(ctx, { remove: [entry(ENTRY_1), entry(ENTRY_2)] });

		expect(deleteUnchanged).toHaveBeenCalledWith([
			{ ...entry(ENTRY_1), note: null },
			{ ...entry(ENTRY_2), note: null }
		]);
		expect(restoreRemoved).not.toHaveBeenCalled();
		expect(result).toEqual({ removedIds: [ENTRY_1], restored: [], changedIds: [ENTRY_2] });
	});

	it('hands the removals to be put back to the database and reports what it restored', async () => {
		const ctx = context();
		const restoreRemoved = vi
			.spyOn(ctx.calendarAvailability, 'restoreRemoved')
			.mockResolvedValue([restoredEntry(ENTRY_1)]);
		const deleteUnchanged = vi.spyOn(ctx.calendarAvailability, 'deleteUnchanged');

		const result = await undoAvailabilityChange(ctx, { restore: [claim(ENTRY_1), claim(ENTRY_2, PERSON_B)] });

		expect(restoreRemoved).toHaveBeenCalledWith([claim(ENTRY_1), claim(ENTRY_2, PERSON_B)]);
		expect(deleteUnchanged).not.toHaveBeenCalled();
		expect(result).toEqual({ removedIds: [], restored: [restoredEntry(ENTRY_1)], changedIds: [ENTRY_2] });
	});

	it('does the adds and the removals of one request together and reports every id neither covered', async () => {
		const ctx = context();
		vi.spyOn(ctx.calendarAvailability, 'deleteUnchanged').mockResolvedValue([]);
		vi.spyOn(ctx.calendarAvailability, 'restoreRemoved').mockResolvedValue([]);

		const result = await undoAvailabilityChange(ctx, { remove: [entry(ENTRY_1)], restore: [claim(ENTRY_2)] });

		expect(result).toEqual({ removedIds: [], restored: [], changedIds: [ENTRY_1, ENTRY_2] });
	});
});

describe('undoAvailabilityChange: access and input', () => {
	it('refuses a Person outside the actor’s Group scope before changing anything', async () => {
		const ctx = context({
			auth: {
				role: 'member',
				isPrivileged: false,
				capabilityMap: {
					calendar: 'operate',
					personnel: 'view',
					training: 'view',
					criticalTasks: 'view',
					onboarding: 'view',
					ratingScheme: 'view'
				},
				scopeSet: groupCoverageForTest({ kind: 'groups', groupIds: ['group-a'] })
			}
		});
		ctx.store.seed('availability_entries', [row(ENTRY_1, { personnel_id: PERSON_B })]);

		await expect(
			undoAvailabilityChange(ctx, {
				remove: [entry(ENTRY_1, { personnelId: PERSON_B })],
				restore: [{ id: ENTRY_2, personnelId: PERSON_A }]
			})
		).rejects.toMatchObject({ status: 403 });
		expect(await ctx.rawStore.findMany('availability_entries', 'test-org')).toEqual([
			row(ENTRY_1, { personnel_id: PERSON_B })
		]);
	});

	it('reports an entry of a Person who is gone instead of failing the rest', async () => {
		const ctx = context();
		const GONE = '00000000-0000-4000-8000-000000000099';
		const restoreRemoved = vi.spyOn(ctx.calendarAvailability, 'restoreRemoved').mockResolvedValue([]);

		const result = await undoAvailabilityChange(ctx, {
			restore: [
				{ id: ENTRY_1, personnelId: PERSON_A },
				{ id: ENTRY_2, personnelId: GONE }
			]
		});

		expect(restoreRemoved).toHaveBeenCalledWith([{ id: ENTRY_1, personnelId: PERSON_A }]);
		expect(result.changedIds).toEqual([ENTRY_1, ENTRY_2]);
	});

	it.each([
		['nothing to undo', {}],
		['a repeated id', { remove: [entry(ENTRY_1)], restore: [{ id: ENTRY_1, personnelId: PERSON_A }] }],
		['an end before the start', { remove: [entry(ENTRY_1, { startDate: '2026-11-12', endDate: '2026-11-10' })] }],
		['entry values in place of a restore claim', { restore: [entry(ENTRY_1)] }],
		[
			'more than 500 entries',
			{ remove: Array.from({ length: 501 }, (_, i) => entry(`00000000-0000-4000-9000-${String(i).padStart(12, '0')}`)) }
		]
	])('rejects %s with 400', async (_name, input) => {
		await expect(undoAvailabilityChange(context(), input)).rejects.toMatchObject({ status: 400 });
	});
});
