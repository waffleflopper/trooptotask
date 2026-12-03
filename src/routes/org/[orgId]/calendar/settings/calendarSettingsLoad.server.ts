import { POLICY_ACTION_CATALOG } from '$lib/access/policyEvaluator';
import { loadWithRequest } from '$lib/server/adapters/httpAdapter';
import {
	createRequestRosterSettingsContext,
	type AdmittedOrganizationRequest
} from '$lib/server/adapters/requestContexts.server';

/** The rank catalog the assignment type editor offers for roster pool rules. */
export function loadCalendarSettingsRankCatalog(request: AdmittedOrganizationRequest) {
	return loadWithRequest(request, {
		context: createRequestRosterSettingsContext,
		policyAction: POLICY_ACTION_CATALOG.calendar.viewAvailability,
		policyResource: { kind: 'unscoped' },
		defer: true,
		fn: (ctx) => ctx.loadRankCatalog()
	});
}
