import type { PageServerLoad } from './$types';
import { viewerTimeZone } from '$lib/server/adapters/viewerDay.server';
import { VIEWER_DAY_DEPENDENCY } from '$lib/utils/viewerTimeZone';
import { loadArchivesSettings } from '$lib/server/adapters/settings/settingsArchives.server';
import { loadSettingsPage } from '$lib/server/adapters/settings/settingsLoad.server';
import { createSettingsArchivesContext } from '$lib/server/adapters/settings/settingsRequestContexts.server';
import { ARCHIVED_PEOPLE_DEPENDENCY } from '$features/organization/contracts';

export const load: PageServerLoad = (event) => {
	event.depends(ARCHIVED_PEOPLE_DEPENDENCY, VIEWER_DAY_DEPENDENCY);
	return loadSettingsPage(event, createSettingsArchivesContext, async (ctx, { common }) => ({
		archivesSettings: await loadArchivesSettings(ctx, {
			isAdmin: common.isAdmin,
			timeZone: viewerTimeZone(event.cookies)
		})
	}));
};
