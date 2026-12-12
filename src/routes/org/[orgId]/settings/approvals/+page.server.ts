import { createRequestDeletionRequestStore } from '$lib/server/adapters/httpAdapter';
import type { PageServerLoad } from './$types';
import { loadApprovalsSettings } from '$features/deletion-requests/index.server';
import { loadSettingsPage } from '$lib/server/adapters/settings/settingsLoad.server';
import { createSettingsApprovalsContext } from '$lib/server/adapters/settings/settingsRequestContexts.server';
import { PENDING_APPROVALS_DEPENDENCY } from '$features/deletion-requests/contracts';

export const load: PageServerLoad = (event) => {
	event.depends(PENDING_APPROVALS_DEPENDENCY);
	return loadSettingsPage(event, createSettingsApprovalsContext, async (ctx) =>
		loadApprovalsSettings({ auth: ctx.auth, audit: ctx.audit, store: createRequestDeletionRequestStore(event.locals) })
	);
};
