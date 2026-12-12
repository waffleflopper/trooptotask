import type { PageServerLoad } from './$types';
import { loadSettingsPage } from '$lib/server/adapters/settings/settingsLoad.server';
import { loadSettingsOverview } from '$lib/server/adapters/settings/settingsOverview.server';
import { createSettingsOverviewContext } from '$lib/server/adapters/settings/settingsRequestContexts.server';

export const load: PageServerLoad = (event) =>
	loadSettingsPage(event, createSettingsOverviewContext, (ctx) => ({
		settingsOverview: loadSettingsOverview(ctx)
	}));
