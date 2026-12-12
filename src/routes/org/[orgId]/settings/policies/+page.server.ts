import type { PageServerLoad } from './$types';
import { viewerToday } from '$lib/server/adapters/viewerDay.server';
import { VIEWER_DAY_DEPENDENCY } from '$lib/utils/viewerTimeZone';
import { loadSettingsPage } from '$lib/server/adapters/settings/settingsLoad.server';
import { loadPoliciesSettings } from '$lib/server/adapters/settings/settingsPolicies.server';
import { createSettingsPoliciesContext } from '$lib/server/adapters/settings/settingsRequestContexts.server';

export const load: PageServerLoad = (event) => {
	event.depends(VIEWER_DAY_DEPENDENCY);
	return loadSettingsPage(event, createSettingsPoliciesContext, async (ctx) => ({
		policiesSettings: await loadPoliciesSettings(ctx, { today: viewerToday(event.cookies) })
	}));
};
