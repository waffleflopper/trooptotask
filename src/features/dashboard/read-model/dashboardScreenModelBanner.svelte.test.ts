import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createDashboardScreenModel, type DashboardScreenModel } from './dashboardScreenModel.svelte';
import { rosterStore } from '$features/personnel';
import {
	calendarStatusSource as statusTypesStore,
	calendarAvailabilitySource as availabilityStore
} from '$features/calendar';
import type { DashboardWorkspaceResult } from '../contracts';
import type { DashboardPageData } from '../contracts';

const mutableRosterStore = rosterStore as unknown as { items: Array<Record<string, unknown>> };
const mutableStatusTypesStore = statusTypesStore as unknown as { items: Array<Record<string, unknown>> };
const mutableAvailabilityStore = availabilityStore as unknown as { items: Array<Record<string, unknown>> };

vi.mock('$app/env', () => ({ browser: false }));

vi.mock('$features/personnel', () => ({
	rosterStore: { items: [] },
	groupsStore: { items: [] },
	pinnedGroupsStore: { list: [], load: vi.fn() }
}));
vi.mock('$features/calendar', () => ({
	calendarStatusSource: { items: [] },
	calendarAvailabilitySource: { items: [] },
	calendarAssignmentsSource: { assignments: [], types: [] }
}));
vi.mock('$features/training', () => ({
	trainingTypesStore: { items: [] }
}));

function makeWorkspaceData(overrides: Record<string, unknown> = {}) {
	return {
		availabilityEntries: [],
		assignmentTypes: [],
		todayAssignments: [],
		range: { rangeStart: '2026-04-30', rangeEnd: '2026-05-15' },
		pinnedGroups: [],
		activeOnboardings: [],
		hasAnyOnboardingTemplate: true,
		ratingSchemeEntries: [],
		personnel: [],
		groups: [],
		statusTypes: [],
		trainingTypes: [],
		lossWarningWindowDays: 180,
		strengthFloorPercent: 80,
		trainingReadinessGoalPercent: 90,
		awardTrackingAcknowledgedPersonnelIds: [],
		specialDays: [],
		...overrides
	};
}

function makeData(
	overrides: Partial<DashboardPageData> = {},
	workspaceOverrides: Record<string, unknown> = {}
): DashboardPageData {
	return {
		orgId: 'org-1',
		orgName: 'Test Unit',
		taskings: { status: 'off' },
		adminAttention: { status: 'off' },
		userId: 'user-1',
		viewerDay: { date: '2026-04-23', timeZone: 'UTC' },
		disabledFeatures: [],
		dashboard: {
			workspaceKey: 'dashboard',
			data: makeWorkspaceData(workspaceOverrides),
			hydration: { orgId: 'org-1' } as DashboardWorkspaceResult['hydration']
		},
		trainingSummary: null,
		ictlSummary: null,
		summaryFailed: false,
		onboardingTrainingCompletions: [],
		...overrides
	};
}

describe('DashboardScreenModel (migrated context coverage)', () => {
	let ctx: DashboardScreenModel;

	beforeEach(() => {
		vi.restoreAllMocks();
		mutableRosterStore.items = [];
		mutableStatusTypesStore.items = [];
		mutableAvailabilityStore.items = [];
		ctx = createDashboardScreenModel(makeData());
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	describe('today', () => {
		it("is the page load's viewer day even when the browser clock reads another day", () => {
			vi.useFakeTimers({ toFake: ['Date'] });
			vi.setSystemTime(new Date('2026-10-20T03:00:00Z'));
			const model = createDashboardScreenModel(
				makeData({ viewerDay: { date: '2026-10-19', timeZone: 'America/Los_Angeles' } })
			);

			expect(model.today).toBe('2026-10-19');
		});
	});

	describe('strength', () => {
		it('reads everyone available at 100 percent with no store data', () => {
			const { bottomLine } = ctx.strength;
			expect([ctx.totalPersonnel, bottomLine.available, bottomLine.assigned, bottomLine.percent]).toEqual([
				0, 0, 0, 100
			]);
		});

		it('reflects streamed store data and ignores availability outside the loaded personnel scope', () => {
			mutableRosterStore.items = [{ id: 'p1', rank: 'SGT', lastName: 'Smith', firstName: 'Jane' }];
			mutableStatusTypesStore.items = [
				{ id: 'st1', name: 'Leave', color: '#111111', textColor: '#ffffff', sortOrder: 0 }
			];
			mutableAvailabilityStore.items = [
				{
					id: 'a1',
					personnelId: 'p1',
					statusTypeId: 'st1',
					startDate: ctx.today,
					endDate: ctx.today
				},
				{
					id: 'a2',
					personnelId: 'outside-scope',
					statusTypeId: 'st1',
					startDate: ctx.today,
					endDate: ctx.today
				}
			];

			const { bottomLine } = ctx.strength;
			expect([bottomLine.available, bottomLine.assigned]).toEqual([0, 1]);
			expect(bottomLine.outPeople.map(({ personnelId, statusTypeId }) => [personnelId, statusTypeId])).toEqual([
				['p1', 'st1']
			]);
		});
	});
});
