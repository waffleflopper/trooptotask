import { fetchDashboardBootstrap } from '$features/dashboard/index.server';
import { POLICY_ACTION_CATALOG } from '$lib/access/policyEvaluator';
import { loadWithRequest } from '$lib/server/adapters/httpAdapter';
import { createRequestDashboardWorkspaceContext } from '$lib/server/adapters/dashboardRequestContexts.server';
import { createDatedLaneSnapshot, createLaneSnapshot, type DeferredData } from '$lib/server/adapters/streamedWorkspace';
import { isPromiseLike } from '$lib/utils/streamedRouteData';
import type { FeatureLaneWorkspaceRequestContext } from '$lib/server/adapters/featureLaneWorkspaceLoad';
import { readConfirmedChangeCookies, type ConfirmedChangesByTab } from '$lib/stores/core';

import {
	DASHBOARD_WORKSPACE_KEY,
	type DashboardAssignmentsHydrationItems,
	type DashboardWorkspaceData,
	type DashboardWorkspaceHydration,
	type DashboardWorkspaceResult
} from '$features/dashboard/contracts';
export interface DashboardWorkspaceRequestContext extends FeatureLaneWorkspaceRequestContext {
	locals: App.Locals;
}

export interface DashboardWorkspaceRouteData {
	[DASHBOARD_WORKSPACE_KEY]: DeferredData<DashboardWorkspaceResult>;
}

function createDashboardAssignmentsItems(
	data: DashboardWorkspaceData
): DashboardAssignmentsHydrationItems | Promise<DashboardAssignmentsHydrationItems> {
	if (isPromiseLike(data.todayAssignments)) {
		return data.todayAssignments.then((assignments) => ({
			types: data.assignmentTypes,
			assignments
		}));
	}

	return {
		types: data.assignmentTypes,
		assignments: data.todayAssignments
	};
}

function createDashboardWorkspaceHydration(
	orgId: string,
	data: DashboardWorkspaceData,
	confirmedChangesByTab: ConfirmedChangesByTab
): DashboardWorkspaceHydration {
	return {
		orgId,
		confirmedChangesByTab,
		personnel: createLaneSnapshot(data.personnel),
		groups: createLaneSnapshot(data.groups),
		statusTypes: createLaneSnapshot(data.statusTypes),
		availabilityEntries: createDatedLaneSnapshot(data.availabilityEntries, data.range),
		calendarAssignments: createDatedLaneSnapshot(createDashboardAssignmentsItems(data), data.range),
		trainingTypes: createLaneSnapshot(data.trainingTypes),
		pinnedGroups: createLaneSnapshot(data.pinnedGroups)
	};
}

async function createDashboardWorkspaceBootstrap(
	context: DashboardWorkspaceRequestContext
): Promise<DashboardWorkspaceRouteData> {
	const deferred = await loadWithRequest(context.request, {
		context: createRequestDashboardWorkspaceContext,
		policyAction: POLICY_ACTION_CATALOG.identity.viewDashboard,
		defer: true,
		fn: async (ctx) => {
			const data = await fetchDashboardBootstrap(ctx);
			return {
				workspaceKey: DASHBOARD_WORKSPACE_KEY,
				data,
				hydration: createDashboardWorkspaceHydration(
					ctx.auth.orgId,
					data,
					readConfirmedChangeCookies(context.cookies.getAll())
				)
			} satisfies DashboardWorkspaceResult;
		}
	});

	return {
		dashboard: deferred
	};
}

const requestWorkspaces = new WeakMap<App.Locals, Map<string, Promise<DashboardWorkspaceRouteData>>>();

export function streamDashboardWorkspaceBootstrap(
	context: DashboardWorkspaceRequestContext
): Promise<DashboardWorkspaceRouteData> {
	let workspaces = requestWorkspaces.get(context.locals);
	if (!workspaces) {
		workspaces = new Map();
		requestWorkspaces.set(context.locals, workspaces);
	}
	const { orgId } = context.request.auth;
	let workspace = workspaces.get(orgId);
	if (!workspace) {
		workspace = createDashboardWorkspaceBootstrap(context);
		workspaces.set(orgId, workspace);
	}
	return workspace;
}
