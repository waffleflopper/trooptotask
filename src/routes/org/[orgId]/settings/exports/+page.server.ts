import type { PageServerLoad } from './$types';
import { loadSettingsPage } from '$lib/server/adapters/settings/settingsLoad.server';
import { loadExportsSettings } from '$lib/server/adapters/settings/settingsExports.server';
import { createSettingsUnitSummaryContext } from '$lib/server/adapters/settings/settingsRequestContexts.server';

export const load: PageServerLoad = (event) =>
	loadSettingsPage(event, createSettingsUnitSummaryContext, (ctx) => ({
		exportsSettings: loadExportsSettings(ctx)
	}));
