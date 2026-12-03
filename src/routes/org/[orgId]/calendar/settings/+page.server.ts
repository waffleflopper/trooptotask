import { buildLayoutRequest } from '$lib/server/adapters/requestContexts.server';
import type { PageServerLoad } from './$types';
import { loadCalendarSettingsRankCatalog } from './calendarSettingsLoad.server';

export const load: PageServerLoad = async (event) => {
	event.depends('app:org-core');
	return {
		rankCatalog: await loadCalendarSettingsRankCatalog(await buildLayoutRequest(event.locals, event.params.orgId))
	};
};
