import type { LayoutServerLoad } from './$types';
import { streamReadyFeatureLaneWorkspace } from '$lib/server/adapters/featureLaneWorkspaceLoad';
import { streamCalendarWorkspaceBootstrap } from './calendarWorkspaceDelivery.server';

const CALENDAR_PAGE_ROUTE = '/org/[orgId]/calendar';

export function _createCalendarLayoutLoad(): LayoutServerLoad {
	return async (event) =>
		streamReadyFeatureLaneWorkspace(event, {
			dependencies: ['app:org-core', 'app:calendar-data'],
			streamWorkspace: (context) =>
				streamCalendarWorkspaceBootstrap(context, { openingEvents: event.route.id === CALENDAR_PAGE_ROUTE })
		});
}

export const load: LayoutServerLoad = _createCalendarLayoutLoad();
