import { createSupabaseStorageAdapter } from '../supabaseStorage';
import type { AdmittedOrganizationRequest } from './admission.server';
import {
	createSupabaseGroupPersistence,
	createSupabaseRankCatalogPersistence,
	createSupabaseSignInRosterPersonnelLookupPort,
	listGroupCatalog,
	loadOrganizationRankCatalog
} from '$features/personnel/index.server';
import {
	createSupabaseSignInRosterPersistence,
	createSupabaseSignInRosterScanPort
} from '$features/sign-in-rosters/index.server';
import { getAdminClient } from '$lib/server/supabase';

export function createRequestSignInRosterContext(request: AdmittedOrganizationRequest) {
	return {
		orgId: request.auth.orgId,
		persistence: createSupabaseSignInRosterPersistence(request.supabase, {
			orgId: request.auth.orgId,
			scopeSet: request.auth.scopeSet
		}),
		storage: createSupabaseStorageAdapter(request.supabase),
		audit: request.audit
	};
}

export function createRequestSignInRosterCreationContext(request: AdmittedOrganizationRequest) {
	const rankCatalog = createSupabaseRankCatalogPersistence(request.supabase, request.auth.orgId);
	return {
		...createRequestSignInRosterContext(request),
		userId: request.auth.userId,
		scopeSet: request.auth.scopeSet,
		personnelLookup: createSupabaseSignInRosterPersonnelLookupPort(getAdminClient),
		listGroupCatalog: () =>
			listGroupCatalog({
				groups: createSupabaseGroupPersistence(request.supabase, request.auth.orgId, request.auth.scopeSet)
			}),
		loadRankCatalog: () =>
			loadOrganizationRankCatalog(
				{ auth: request.auth, rankCatalog: rankCatalog },
				{ authorization: 'training-records' }
			)
	};
}

export function createRequestSignInRosterUploadContext(request: AdmittedOrganizationRequest) {
	return {
		...createRequestSignInRosterContext(request),
		actor: request.auth,
		scans: createSupabaseSignInRosterScanPort(request.supabase, getAdminClient)
	};
}
