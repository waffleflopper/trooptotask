import type { FeatureLaneWorkspaceRequestContext } from '$lib/server/adapters/featureLaneWorkspaceLoad';
import { POLICY_ACTION_CATALOG } from '$lib/access/policyEvaluator';
import { loadWithRequest } from '$lib/server/adapters/httpAdapter';
import { createRequestCalendarWorkspaceContext } from '$lib/server/adapters/calendarRequestContexts.server';
import {
	createDatedLaneSnapshot,
	createLaneSnapshot,
	settleWorkspaceDenial
} from '$lib/server/adapters/streamedWorkspace';
import { isPromiseLike } from '$lib/utils/streamedRouteData';
import {
	fetchCalendarBootstrap,
	getActiveOnboardingPersonnelIds,
	CALENDAR_WORKSPACE_LANE_KEY,
	type CalendarAssignmentsHydrationItems,
	type CalendarBootstrap,
	type CalendarDateRange,
	type CalendarWorkspaceHydration,
	type CalendarWorkspaceRouteData,
	type CalendarWorkspaceResult
} from '$features/calendar/index.server';
import type { AssignmentType, DailyAssignment } from '$features/calendar/contracts';
import { withCalendarTiming } from '$features/calendar/index.server';
import { CALENDAR_ANCHOR_COOKIE, resolveCalendarAnchorDate } from '$features/calendar/index.server';
import { initialCalendarCoverage } from '$features/calendar/index.server';
import { viewerToday } from '$lib/server/adapters/viewerDay.server';
import { formatDate } from '$lib/utils/dates';
import { readConfirmedChangeCookies, type ConfirmedChangesByTab } from '$lib/stores/core';

function createCalendarAssignmentsItems(
	assignmentTypes: AssignmentType[],
	dailyAssignments: DailyAssignment[] | Promise<DailyAssignment[]>
): CalendarAssignmentsHydrationItems | Promise<CalendarAssignmentsHydrationItems> {
	if (isPromiseLike(dailyAssignments)) {
		return dailyAssignments.then((assignments) => ({
			types: assignmentTypes,
			assignments
		}));
	}

	return {
		types: assignmentTypes,
		assignments: dailyAssignments
	};
}

export function createCalendarWorkspaceHydration(
	orgId: string,
	data: CalendarBootstrap,
	confirmedChangesByTab: ConfirmedChangesByTab = {}
): CalendarWorkspaceHydration {
	return {
		orgId,
		confirmedChangesByTab,
		personnel: createLaneSnapshot(data.personnel),
		groups: createLaneSnapshot(data.groups),
		statusTypes: createLaneSnapshot(data.statusTypes),
		availabilityEntries: createDatedLaneSnapshot(data.availabilityEntries, data.availabilityRange),
		specialDays: createDatedLaneSnapshot(data.specialDays, data.specialDaysRange),
		calendarAssignments: createDatedLaneSnapshot(
			createCalendarAssignmentsItems(data.assignmentTypes, data.dailyAssignments),
			{ rangeStart: data.rangeStart, rangeEnd: data.rangeEnd }
		),
		pinnedGroups: createLaneSnapshot(data.pinnedGroups)
	};
}

function createSpecialDaysCatalogRange(anchorDate: Date, today: Date): CalendarDateRange {
	const years = [anchorDate.getFullYear(), today.getFullYear()];
	return {
		rangeStart: `${Math.min(...years) - 1}-01-01`,
		rangeEnd: `${Math.max(...years) + 2}-12-31`
	};
}

export async function streamCalendarWorkspaceBootstrap(
	context: FeatureLaneWorkspaceRequestContext,
	{ openingEvents = false }: { openingEvents?: boolean } = {}
): Promise<CalendarWorkspaceRouteData> {
	const deferred = await loadWithRequest(context.request, {
		context: createRequestCalendarWorkspaceContext,
		policyAction: POLICY_ACTION_CATALOG.calendar.viewAvailability,
		policyResource: { kind: 'unscoped' },
		defer: true,
		fn: async (ctx) => {
			const today = new Date();
			const anchorDate = resolveCalendarAnchorDate(context.cookies.get(CALENDAR_ANCHOR_COOKIE), today);
			const { availability, assignments } = initialCalendarCoverage(anchorDate, formatDate(today));
			const data = await withCalendarTiming(context.request.auth.orgId, 'workspace-bootstrap', async () => {
				const [calendarData, activeOnboardingPersonnelIds] = await Promise.all([
					fetchCalendarBootstrap(ctx, {
						...assignments,
						availabilityRange: availability,
						specialDaysRange: createSpecialDaysCatalogRange(anchorDate, today),
						...(openingEvents && { today: viewerToday(context.cookies) })
					}),
					getActiveOnboardingPersonnelIds(ctx)
				]);

				return {
					...calendarData,
					activeOnboardingPersonnelIds
				};
			});

			return {
				laneKey: CALENDAR_WORKSPACE_LANE_KEY,
				data,
				hydration: createCalendarWorkspaceHydration(
					ctx.auth.orgId,
					data,
					readConfirmedChangeCookies(context.cookies.getAll())
				)
			} satisfies CalendarWorkspaceResult;
		}
	});

	return {
		calendar: { data: settleWorkspaceDenial(deferred.data, CALENDAR_WORKSPACE_LANE_KEY) }
	};
}
