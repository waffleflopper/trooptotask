import type { LayoutServerLoad } from './$types';
import { streamReadyFeatureLaneWorkspace } from '$lib/server/adapters/featureLaneWorkspaceLoad';
import {
	streamDashboardWorkspaceBootstrap,
	type DashboardWorkspaceRequestContext,
	type DashboardWorkspaceRouteData
} from './dashboardWorkspace.server';

export interface DashboardLayoutLoadDeps {
	streamDashboardWorkspace?: (context: DashboardWorkspaceRequestContext) => Promise<DashboardWorkspaceRouteData>;
}

export function _createDashboardLayoutLoad(deps: DashboardLayoutLoadDeps = {}): LayoutServerLoad {
	const streamDashboardWorkspace = deps.streamDashboardWorkspace ?? streamDashboardWorkspaceBootstrap;

	return async (event) =>
		streamReadyFeatureLaneWorkspace(event, {
			dependencies: ['app:org-core', 'app:dashboard-data'],
			streamWorkspace: (context) => streamDashboardWorkspace({ ...context, locals: event.locals })
		});
}

export const load: LayoutServerLoad = _createDashboardLayoutLoad();
