import { createSupabaseOrganizationSetupPort } from '$features/organization/index.server';
import type { SetupBranch } from '$features/organization/contracts';
import { configureOrganizationRankServices } from '$features/personnel/index.server';
import { createRequestRankCatalogContext } from '$lib/server/adapters/personnelRequestContexts.server';
import type { AdmittedOrganizationRequest } from '$lib/server/adapters/admission.server';

export function createSetupWriteContext(request: AdmittedOrganizationRequest) {
	return {
		auth: request.auth,
		audit: request.audit,
		organizationSetup: createSupabaseOrganizationSetupPort(request.supabase)
	};
}

export function createSetupBranchWriteContext(request: AdmittedOrganizationRequest) {
	const ranks = createRequestRankCatalogContext(request);
	return {
		...createSetupWriteContext(request),
		configureBranchRanks: (service: SetupBranch) => configureOrganizationRankServices(ranks, { service })
	};
}
