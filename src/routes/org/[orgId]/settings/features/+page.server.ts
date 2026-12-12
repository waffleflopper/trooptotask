import type { PageServerLoad } from './$types';
import { loadSettingsPage } from '$lib/server/adapters/settings/settingsLoad.server';
import { loadFeaturesSettings } from '$lib/server/adapters/settings/settingsFeatures.server';
import { createSettingsFeaturesContext } from '$lib/server/adapters/settings/settingsRequestContexts.server';

export const load: PageServerLoad = (event) =>
	loadSettingsPage(event, createSettingsFeaturesContext, async (ctx) => ({
		featuresSettings: await loadFeaturesSettings(ctx)
	}));
