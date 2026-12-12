import { LAST_EXPORT_DEPENDENCY, type LastExportData } from '$features/data-export/index.web';
import type { LayoutServerLoad } from './$types';
import { loadSettingsPage } from '$lib/server/adapters/settings/settingsLoad.server';
import { loadLastExport } from '$lib/server/adapters/settings/settingsExports.server';
import { createSettingsUnitSummaryContext } from '$lib/server/adapters/settings/settingsRequestContexts.server';

export const load = (async (event): Promise<{ lastExport: LastExportData }> => {
	event.depends(LAST_EXPORT_DEPENDENCY);
	const { lastExport } = await loadSettingsPage(event, createSettingsUnitSummaryContext, (ctx) => ({
		lastExport: loadLastExport(ctx)
	}));
	return { lastExport };
}) satisfies LayoutServerLoad;
