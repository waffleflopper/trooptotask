import { groupCoverageForTest } from '$lib/access/test-support/groupCoverage';
import { describe, it, expect } from 'vitest';
import type { createInMemoryDataStore, createTestAuthContext } from '$lib/server/adapters/inMemory.test-support';
import { createQueryPortsContext } from './calendarPersistence.test-support.server';
import {
	fetchCalendarData,
	fetchCalendarBootstrap,
	getActiveOnboardingPersonnelIds
} from '$features/calendar/index.server';

const ORG = 'test-org';

function buildCtx(overrides?: { auth?: Parameters<typeof createTestAuthContext>[0] }) {
	return createQueryPortsContext({ auth: { orgId: ORG, ...overrides?.auth } });
}

const RANGE = { rangeStart: '2026-03-01', rangeEnd: '2026-03-31' };

function seedCalendarData(store: ReturnType<typeof createInMemoryDataStore>) {
	store.seed('personnel', [
		{
			id: 'p1',
			organization_id: ORG,
			rank: 'SGT',
			last_name: 'Smith',
			first_name: 'John',
			mos: '11B',
			clinic_role: 'Medic',
			group_id: 'g1',
			groups: { name: 'Alpha' },
			archived_at: null
		},
		{
			id: 'p2',
			organization_id: ORG,
			rank: 'CPL',
			last_name: 'Jones',
			first_name: 'Jane',
			mos: '68W',
			clinic_role: 'Nurse',
			group_id: 'g2',
			groups: { name: 'Bravo' },
			archived_at: null
		}
	]);
	store.seed('groups', [
		{ id: 'g1', organization_id: ORG, name: 'Alpha', sort_order: 0 },
		{ id: 'g2', organization_id: ORG, name: 'Bravo', sort_order: 1 }
	]);
	store.seed('status_types', [
		{ id: 'st1', organization_id: ORG, name: 'Leave', color: '#ff0', text_color: '#000', sort_order: 0 }
	]);
	store.seed('availability_entries', [
		{
			id: 'a1',
			organization_id: ORG,
			personnel_id: 'p1',
			status_type_id: 'st1',
			start_date: '2026-03-01',
			end_date: '2026-03-05',
			note: null
		}
	]);
	store.seed('special_days', [
		{ id: 'sd1', organization_id: ORG, date: '2026-03-15', name: 'Training Holiday', type: 'org-closure' }
	]);
	store.seed('assignment_types', [
		{
			id: 'at1',
			organization_id: ORG,
			name: 'CQ',
			short_name: 'CQ',
			assign_to: 'personnel',
			color: '#ef4444',
			sort_order: 0,
			roster_pool_rules: null,
			roster_weekend_mode: 'same'
		}
	]);
	store.seed('daily_assignments', [
		{ id: 'da1', organization_id: ORG, date: '2026-03-10', assignment_type_id: 'at1', assignee_id: 'p1' }
	]);
	store.seed('user_pinned_groups', [
		{ id: 'pg1', organization_id: ORG, user_id: 'test-user', group_id: 'g1', sort_order: 0 }
	]);
}

describe('fetchCalendarData', () => {
	it('requires an authoritative Calendar view policy decision', async () => {
		const ctx = buildCtx({
			auth: {
				capabilityMap: {
					calendar: 'none',
					personnel: 'configure',
					training: 'configure',
					criticalTasks: 'configure',
					onboarding: 'configure',
					ratingScheme: 'configure'
				}
			}
		});

		await expect(fetchCalendarData(ctx, RANGE)).rejects.toMatchObject({
			status: 403,
			message: 'You do not have permission to view calendar data'
		});
	});

	it('filters Calendar personnel-backed bootstrap reads to the shared multi-Group scope set', async () => {
		const ctx = buildCtx({
			auth: {
				role: 'member',
				isPrivileged: false,
				capabilityMap: {
					calendar: 'view',
					personnel: 'none',
					training: 'none',
					criticalTasks: 'none',
					onboarding: 'none',
					ratingScheme: 'none'
				},
				scopeSet: groupCoverageForTest({ kind: 'groups', groupIds: ['g1', 'g2'] })
			}
		});
		ctx.store.seed('groups', [
			{ id: 'g1', name: 'Alpha', organization_id: ORG, sort_order: 1 },
			{ id: 'g2', name: 'Bravo', organization_id: ORG, sort_order: 2 },
			{ id: 'g3', name: 'Charlie', organization_id: ORG, sort_order: 3 }
		]);
		ctx.store.seed('personnel', [
			{
				id: 'p1',
				organization_id: ORG,
				rank: 'SGT',
				last_name: 'Able',
				first_name: 'Ann',
				mos: '11B',
				clinic_role: 'NCO',
				group_id: 'g1',
				groups: { name: 'Alpha' },
				archived_at: null
			},
			{
				id: 'p2',
				organization_id: ORG,
				rank: 'SPC',
				last_name: 'Baker',
				first_name: 'Bo',
				mos: '11B',
				clinic_role: 'Soldier',
				group_id: 'g2',
				groups: { name: 'Bravo' },
				archived_at: null
			},
			{
				id: 'p3',
				organization_id: ORG,
				rank: 'PFC',
				last_name: 'Clark',
				first_name: 'Cam',
				mos: '11B',
				clinic_role: 'Soldier',
				group_id: 'g3',
				groups: { name: 'Charlie' },
				archived_at: null
			},
			{
				id: 'p4',
				organization_id: ORG,
				rank: 'PFC',
				last_name: 'Old',
				first_name: 'Olive',
				mos: '11B',
				clinic_role: 'Soldier',
				group_id: 'g1',
				groups: { name: 'Alpha' },
				archived_at: '2026-02-01T00:00:00Z'
			}
		]);
		ctx.store.seed('availability_entries', [
			{
				id: 'ae-1',
				organization_id: ORG,
				personnel_id: 'p1',
				status_type_id: 'st1',
				start_date: '2026-03-01',
				end_date: '2026-03-01',
				note: null
			},
			{
				id: 'ae-2',
				organization_id: ORG,
				personnel_id: 'p3',
				status_type_id: 'st1',
				start_date: '2026-03-01',
				end_date: '2026-03-01',
				note: null
			}
		]);
		ctx.store.seed('daily_assignments', [
			{ id: 'da-1', organization_id: ORG, date: '2026-03-01', assignment_type_id: 'at1', assignee_id: 'p2' },
			{ id: 'da-2', organization_id: ORG, date: '2026-03-01', assignment_type_id: 'at1', assignee_id: 'p3' },
			{ id: 'da-3', organization_id: ORG, date: '2026-03-01', assignment_type_id: 'at1', assignee_id: 'g1' },
			{ id: 'da-4', organization_id: ORG, date: '2026-03-01', assignment_type_id: 'at1', assignee_id: 'p4' }
		]);

		const result = await fetchCalendarBootstrap(ctx, RANGE);

		expect(result.personnel.map((person) => person.id)).toEqual(['p1', 'p2']);
		expect(result.groups.map((group) => group.id)).toEqual(['g1', 'g2']);
		await expect(result.availabilityEntries).resolves.toEqual([
			expect.objectContaining({ id: 'ae-1', personnelId: 'p1' })
		]);
		await expect(result.dailyAssignments).resolves.toEqual([
			expect.objectContaining({ id: 'da-1', assigneeId: 'p2' }),
			expect.objectContaining({ id: 'da-3', assigneeId: 'g1' }),
			expect.objectContaining({ id: 'da-4', assigneeId: 'p4' })
		]);
	});

	it('excludes availability entries outside the date range (overlap logic)', async () => {
		const ctx = buildCtx();
		ctx.store.seed('availability_entries', [
			{
				id: 'before',
				organization_id: ORG,
				personnel_id: 'p1',
				status_type_id: 'st1',
				start_date: '2026-01-01',
				end_date: '2026-01-15',
				note: null
			}
		]);
		ctx.store.seed('availability_entries', [
			{
				id: 'after',
				organization_id: ORG,
				personnel_id: 'p1',
				status_type_id: 'st1',
				start_date: '2026-05-01',
				end_date: '2026-05-15',
				note: null
			}
		]);
		ctx.store.seed('availability_entries', [
			{
				id: 'overlap',
				organization_id: ORG,
				personnel_id: 'p1',
				status_type_id: 'st1',
				start_date: '2026-02-20',
				end_date: '2026-03-05',
				note: null
			}
		]);

		const result = await fetchCalendarData(ctx, RANGE);

		expect(result.availabilityEntries).toHaveLength(1);
		expect(result.availabilityEntries[0].id).toBe('overlap');
	});

	it('excludes special days and daily assignments outside the date range', async () => {
		const ctx = buildCtx();
		ctx.store.seed('special_days', [
			{ id: 'in', organization_id: ORG, date: '2026-03-15', name: 'In Range', type: 'org-closure' },
			{ id: 'out', organization_id: ORG, date: '2026-05-01', name: 'Out of Range', type: 'org-closure' }
		]);
		ctx.store.seed('daily_assignments', [
			{ id: 'in', organization_id: ORG, date: '2026-03-10', assignment_type_id: 'at1', assignee_id: 'p1' },
			{ id: 'out', organization_id: ORG, date: '2026-01-01', assignment_type_id: 'at1', assignee_id: 'p1' }
		]);

		const result = await fetchCalendarData(ctx, RANGE);

		expect(result.specialDays).toHaveLength(1);
		expect(result.specialDays[0].id).toBe('in');
		expect(result.dailyAssignments).toHaveLength(1);
		expect(result.dailyAssignments[0].id).toBe('in');
	});

	it('filters pinned groups by userId', async () => {
		const ctx = buildCtx({ auth: { userId: 'user-a' } });
		ctx.store.seed('groups', [
			{ id: 'g1', organization_id: ORG, name: 'Alpha', sort_order: 0 },
			{ id: 'g2', organization_id: ORG, name: 'Bravo', sort_order: 1 }
		]);
		ctx.store.seed('user_pinned_groups', [
			{ id: 'pg1', organization_id: ORG, user_id: 'user-a', group_id: 'g1', sort_order: 0 },
			{ id: 'pg2', organization_id: ORG, user_id: 'user-b', group_id: 'g2', sort_order: 0 }
		]);

		const result = await fetchCalendarData(ctx, RANGE);

		expect(result.pinnedGroups).toEqual(['g1']);
	});
});

describe('getActiveOnboardingPersonnelIds', () => {
	it('returns only active marker IDs for visible Personnel in this Organization', async () => {
		const ctx = buildCtx();
		ctx.store.seed('personnel', [
			{ id: 'p-1', organization_id: ORG, group_id: 'g-1' },
			{ id: 'p-2', organization_id: ORG, group_id: 'g-1' },
			{ id: 'p-3', organization_id: ORG, group_id: null },
			{ id: 'foreign', organization_id: 'other-org', group_id: 'g-1' }
		]);
		ctx.store.seed('personnel_onboardings', [
			{ id: 'ob-1', organization_id: ORG, personnel_id: 'p-1', status: 'in_progress' },
			{ id: 'ob-2', organization_id: ORG, personnel_id: 'p-1', status: 'in_progress' },
			{ id: 'ob-3', organization_id: ORG, personnel_id: 'p-2', status: 'completed' },
			{ id: 'ob-4', organization_id: ORG, personnel_id: 'p-3', status: 'in_progress' },
			{ id: 'ob-5', organization_id: 'other-org', personnel_id: 'foreign', status: 'in_progress' }
		]);
		expect(await getActiveOnboardingPersonnelIds(ctx)).toEqual(['p-1', 'p-3']);
	});

	it('preserves owner access to unassigned markers even with an empty Group scope', async () => {
		const ctx = buildCtx({ auth: { role: 'owner', scopeSet: groupCoverageForTest({ kind: 'groups', groupIds: [] }) } });
		ctx.store.seed('personnel', [{ id: 'unassigned', organization_id: ORG, group_id: null }]);
		ctx.store.seed('personnel_onboardings', [
			{ id: 'ob-owner', organization_id: ORG, personnel_id: 'unassigned', status: 'in_progress' }
		]);

		expect(await getActiveOnboardingPersonnelIds(ctx)).toEqual(['unassigned']);
	});

	it('returns no markers without reading them while the unit has Onboarding off', async () => {
		const ctx = {
			...buildCtx(),
			disabledFeatures: ['onboarding' as const],
			onboardingCalendarMarkers: {
				listActivePersonnelIds: async (): Promise<string[]> => {
					throw new Error('Onboarding markers must not be read while Onboarding is off');
				}
			}
		};

		expect(await getActiveOnboardingPersonnelIds(ctx)).toEqual([]);
	});
});

describe('fetchCalendarBootstrap', () => {
	it('returns no Group choices for a Calendar viewer with an empty Group scope', async () => {
		const ctx = buildCtx({
			auth: {
				role: 'member',
				isPrivileged: false,
				scopeSet: groupCoverageForTest({ kind: 'groups', groupIds: [] }),
				capabilityMap: {
					calendar: 'view',
					personnel: 'none',
					training: 'none',
					criticalTasks: 'none',
					onboarding: 'none',
					ratingScheme: 'none'
				}
			}
		});
		seedCalendarData(ctx.store);

		const result = await fetchCalendarBootstrap(ctx, RANGE);

		expect(result.groups).toEqual([]);
		expect(result.pinnedGroups).toEqual([]);
		expect(result.personnel).toEqual([]);
	});

	it.each([
		['bootstrap', fetchCalendarBootstrap],
		['page', fetchCalendarData]
	] as const)('reads no pins for a Group-scoped reader on the %s read', async (_read, read) => {
		const ctx = buildCtx({
			auth: {
				role: 'member',
				isPrivileged: false,
				scopeSet: groupCoverageForTest({ kind: 'groups', groupIds: ['g1'] })
			}
		});
		seedCalendarData(ctx.store);
		ctx.store.seed('user_pinned_groups', [
			{ id: 'pg2', organization_id: ORG, user_id: 'test-user', group_id: 'g2', sort_order: 1 }
		]);

		const result = await read(ctx, RANGE);

		expect(result.pinnedGroups).toEqual([]);
	});

	it('can hydrate a full settings holiday range without widening grid range collections', async () => {
		const ctx = buildCtx();
		ctx.store.seed('special_days', [
			{ id: 'new-year', organization_id: ORG, date: '2026-01-01', name: "New Year's Day", type: 'federal-holiday' },
			{ id: 'march', organization_id: ORG, date: '2026-03-15', name: 'Training Holiday', type: 'org-closure' },
			{ id: 'christmas', organization_id: ORG, date: '2026-12-25', name: 'Christmas Day', type: 'federal-holiday' }
		]);
		ctx.store.seed('availability_entries', [
			{
				id: 'in-range',
				organization_id: ORG,
				personnel_id: 'p1',
				status_type_id: 'st1',
				start_date: '2026-03-01',
				end_date: '2026-03-02',
				note: null
			},
			{
				id: 'out-of-range',
				organization_id: ORG,
				personnel_id: 'p1',
				status_type_id: 'st1',
				start_date: '2026-12-25',
				end_date: '2026-12-25',
				note: null
			}
		]);
		ctx.store.seed('daily_assignments', [
			{ id: 'in-range', organization_id: ORG, date: '2026-03-10', assignment_type_id: 'at1', assignee_id: 'p1' },
			{ id: 'out-of-range', organization_id: ORG, date: '2026-12-25', assignment_type_id: 'at1', assignee_id: 'p1' }
		]);

		const result = await fetchCalendarBootstrap(ctx, {
			...RANGE,
			specialDaysRange: { rangeStart: '2026-01-01', rangeEnd: '2026-12-31' }
		});

		await expect(result.specialDays).resolves.toEqual([
			expect.objectContaining({ id: 'new-year' }),
			expect.objectContaining({ id: 'march' }),
			expect.objectContaining({ id: 'christmas' })
		]);
		await expect(result.availabilityEntries).resolves.toEqual([expect.objectContaining({ id: 'in-range' })]);
		await expect(result.dailyAssignments).resolves.toEqual([expect.objectContaining({ id: 'in-range' })]);
	});
});
