import { groupCoverageForTest } from '$lib/access/test-support/groupCoverage';
import { describe, expect, it, vi } from 'vitest';
import type { AvailabilityImportEntry } from './contracts';
import { createWritePortsContext } from './calendarPersistence.test-support.server';
import { importAvailabilityEntries } from './availabilityImport.server';

const STALE =
	'This row or an entry it overlaps changed since you reviewed it. Import the file again to choose what happens.';

const ALPHA = '00000000-0000-4000-8000-000000000010';
const BRAVO = '00000000-0000-4000-8000-000000000011';
const FOREIGN = '00000000-0000-4000-8000-000000000012';
const LEAVE = '00000000-0000-4000-8000-000000000020';
const TDY = '00000000-0000-4000-8000-000000000021';
const SAVED_LEAVE = '00000000-0000-4000-8000-000000000030';
const SAVED_TDY = '00000000-0000-4000-8000-000000000031';
const BRAVO_LEAVE = '00000000-0000-4000-8000-000000000032';

const OPERATOR = {
	calendar: 'operate',
	personnel: 'view',
	training: 'view',
	criticalTasks: 'view',
	onboarding: 'view',
	ratingScheme: 'view'
} as const;

function row(overrides: Partial<AvailabilityImportEntry> & { replaces?: unknown[] } = {}): AvailabilityImportEntry {
	return {
		personnelId: ALPHA,
		statusTypeId: LEAVE,
		startDate: '2026-12-01',
		endDate: '2026-12-03',
		note: null,
		overlap: 'none',
		...overrides
	} as AvailabilityImportEntry;
}

function context(options?: Parameters<typeof createWritePortsContext>[0]) {
	const ctx = createWritePortsContext(options);
	ctx.store.seed('personnel', [
		{ id: ALPHA, organization_id: 'test-org', group_id: 'group-a' },
		{ id: BRAVO, organization_id: 'test-org', group_id: 'group-b' },
		{ id: FOREIGN, organization_id: 'another-org', group_id: 'group-a' }
	]);
	ctx.store.seed('availability_entries', [
		saved(SAVED_LEAVE, ALPHA, LEAVE, '2026-11-05', '2026-11-12'),
		saved(SAVED_TDY, ALPHA, TDY, '2026-11-10', '2026-11-20'),
		saved(BRAVO_LEAVE, BRAVO, LEAVE, '2026-11-05', '2026-11-12')
	]);
	return ctx;
}

function saved(id: string, personnel_id: string, status_type_id: string, start_date: string, end_date: string) {
	return { id, organization_id: 'test-org', personnel_id, status_type_id, start_date, end_date, note: 'Saved' };
}

const REVIEWED = {
	[SAVED_LEAVE]: {
		id: SAVED_LEAVE,
		statusTypeId: LEAVE,
		startDate: '2026-11-05',
		endDate: '2026-11-12',
		note: 'Saved'
	},
	[SAVED_TDY]: { id: SAVED_TDY, statusTypeId: TDY, startDate: '2026-11-10', endDate: '2026-11-20', note: 'Saved' },
	[BRAVO_LEAVE]: { id: BRAVO_LEAVE, statusTypeId: LEAVE, startDate: '2026-11-05', endDate: '2026-11-12', note: 'Saved' }
};

const calendarRows = (ctx: ReturnType<typeof context>) => ctx.store.findMany('availability_entries', 'test-org');

// Whether a row is stale, overlaps or replaces what is saved is Postgres's call (the import cases in
// calendarAvailabilityPersistence.server.contract.test.ts). These cover what the use case does around it.
describe('importAvailabilityEntries', () => {
	it('reports the rows the database found stale, in the order they were sent', async () => {
		const ctx = context();
		const insertReplacing = vi
			.spyOn(ctx.calendarAvailability, 'insertReplacing')
			.mockResolvedValue({ inserted: 1, deleted: 0, stale: [2, 0] });

		const result = await importAvailabilityEntries(ctx, {
			entries: [row(), row({ startDate: '2026-12-10', endDate: '2026-12-11' }), row({ personnelId: BRAVO })]
		});

		expect(insertReplacing).toHaveBeenCalledOnce();
		expect(result).toEqual({
			added: 1,
			removed: 0,
			errors: [
				{ index: 0, message: STALE },
				{ index: 2, message: STALE }
			]
		});
	});

	it('hands over the reviewed entries only for a row that replaces', async () => {
		const ctx = context();
		const insertReplacing = vi
			.spyOn(ctx.calendarAvailability, 'insertReplacing')
			.mockResolvedValue({ inserted: 3, deleted: 2, stale: [] });

		const result = await importAvailabilityEntries(ctx, {
			entries: [
				row({ overlap: 'keep', replaces: [REVIEWED[SAVED_LEAVE]], alongside: [REVIEWED[SAVED_TDY]] }),
				row({ overlap: 'replace', replaces: [REVIEWED[SAVED_LEAVE]] }),
				row({ overlap: 'none', replaces: [REVIEWED[SAVED_LEAVE]] })
			]
		});

		expect(result).toEqual({ added: 3, removed: 2, errors: [] });
		expect(insertReplacing.mock.calls[0][0].map(({ overlap, replaces }) => [overlap, replaces.length])).toEqual([
			['keep', 0],
			['replace', 1],
			['none', 0]
		]);
		expect(insertReplacing.mock.calls[0][0][0].alongside).toEqual([REVIEWED[SAVED_TDY]]);
	});

	it('refuses people outside the roster or the member scope row by row and saves the rest', async () => {
		const ctx = context({
			auth: {
				role: 'member',
				isPrivileged: false,
				capabilityMap: OPERATOR,
				scopeSet: groupCoverageForTest({ kind: 'groups', groupIds: ['group-a'] })
			}
		});
		const insertReplacing = vi
			.spyOn(ctx.calendarAvailability, 'insertReplacing')
			.mockResolvedValue({ inserted: 1, deleted: 0, stale: [] });

		const result = await importAvailabilityEntries(ctx, {
			entries: [row(), row({ personnelId: BRAVO }), row({ personnelId: FOREIGN })]
		});

		expect(result).toEqual({
			added: 1,
			removed: 0,
			errors: [
				{ index: 1, message: 'This person is not on a roster you can change.' },
				{ index: 2, message: 'This person is not on a roster you can change.' }
			]
		});
		expect(insertReplacing.mock.calls[0][0].map(({ personnelId }) => personnelId)).toEqual([ALPHA]);
	});

	it('writes nothing when every row is refused', async () => {
		const ctx = context({
			auth: {
				role: 'member',
				isPrivileged: false,
				capabilityMap: OPERATOR,
				scopeSet: groupCoverageForTest({ kind: 'groups', groupIds: ['group-a'] })
			}
		});
		const insertReplacing = vi.spyOn(ctx.calendarAvailability, 'insertReplacing');

		const result = await importAvailabilityEntries(ctx, { entries: [row({ personnelId: BRAVO })] });

		expect(result).toEqual({
			added: 0,
			removed: 0,
			errors: [{ index: 0, message: 'This person is not on a roster you can change.' }]
		});
		expect(insertReplacing).not.toHaveBeenCalled();
		expect(ctx.audit.events).toEqual([]);
	});

	it('requires Calendar operation access before reading anything', async () => {
		const ctx = context({ auth: { capabilityMap: { ...OPERATOR, calendar: 'view' } } });

		await expect(importAvailabilityEntries(ctx, { entries: [row()] })).rejects.toMatchObject({
			status: 403,
			message: 'This action requires Calendar operation access'
		});
		expect(await calendarRows(ctx)).toHaveLength(3);
	});
});
