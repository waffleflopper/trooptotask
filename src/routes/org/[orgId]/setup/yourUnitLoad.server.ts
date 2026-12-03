import type { Cookies } from '@sveltejs/kit';
import type { SetupStepKey } from '$features/organization/contracts';
import { requireActiveOrganization } from '$features/organization/index.server';
import { loadPersonnelImportData } from '$features/personnel/index.server';
import { POLICY_ACTION_CATALOG } from '$lib/access/policyEvaluator';
import type { FeatureLaneWorkspaceRequestContext } from '$lib/server/adapters/featureLaneWorkspaceLoad';
import { loadWithContext } from '$lib/server/adapters/httpAdapter';
import { createRequestPersonnelRecordContext } from '$lib/server/adapters/requestContexts.server';
import { settleWorkspaceDenial } from '$lib/server/adapters/streamedWorkspace';
import { viewerToday } from '$lib/server/viewerDay.server';
import { streamCalendarWorkspaceBootstrap } from '../calendar/calendarWorkspaceDelivery.server';
import { loadCalendarSettingsRankCatalog } from '../calendar/settings/calendarSettingsLoad.server';
import { streamPersonnelWorkspace } from '../personnel/personnelWorkspaceStream.server';
import { loadRanksSettings } from '../settings/settingsRanks.server';
import { createSettingsRanksContext } from '../settings/settingsRequestContexts.server';

interface YourUnitStepEvent {
	locals: App.Locals;
	cookies: Cookies;
	params: { orgId: string };
	depends: (...deps: string[]) => void;
}

async function laneRequest(event: YourUnitStepEvent): Promise<FeatureLaneWorkspaceRequestContext> {
	const organization = await requireActiveOrganization(event.locals, event.params.orgId);
	return { locals: event.locals, cookies: event.cookies, orgId: organization.id };
}

/**
 * The editor data a Your unit step embeds, loaded only when that step opens. Each load is the one its Settings or
 * workspace page uses, streamed so the step paints its skeleton first.
 */
export async function loadYourUnitStep(key: SetupStepKey, event: YourUnitStepEvent) {
	switch (key) {
		case 'groups':
			event.depends('app:setup-editor', 'app:personnel-data');
			return { asOf: viewerToday(event.cookies), ...(await streamPersonnelWorkspace(await laneRequest(event))) };
		case 'personnel': {
			event.depends('app:setup-editor', 'app:personnel-data');
			const [workspace, imported] = await Promise.all([
				laneRequest(event).then(streamPersonnelWorkspace),
				loadWithContext(event.locals, event.cookies, event.params.orgId, {
					context: createRequestPersonnelRecordContext,
					policyAction: POLICY_ACTION_CATALOG.personnel.importRecords,
					policyResource: { kind: 'unscoped' },
					defer: true,
					fn: loadPersonnelImportData
				})
			]);
			return {
				asOf: viewerToday(event.cookies),
				...workspace,
				personnelImport: settleWorkspaceDenial(imported.data, 'personnel')
			};
		}
		case 'ranks': {
			event.depends('app:setup-editor', 'app:org-core');
			const { data } = await loadWithContext(event.locals, event.cookies, event.params.orgId, {
				context: createSettingsRanksContext,
				policyAction: POLICY_ACTION_CATALOG.organization.accessGovernance,
				policyResource: { kind: 'organization' },
				defer: true,
				fn: loadRanksSettings
			});
			return { ranksSettings: data };
		}
		case 'calendar': {
			event.depends('app:setup-editor', 'app:org-core', 'app:calendar-data');
			const [workspace, rankCatalog] = await Promise.all([
				laneRequest(event).then(streamCalendarWorkspaceBootstrap),
				loadCalendarSettingsRankCatalog(event)
			]);
			return { ...workspace, rankCatalog };
		}
		default:
			return {};
	}
}
