import type { Session } from '@supabase/supabase-js';
import { error, type RequestEvent } from '@sveltejs/kit';
import {
	readOrganizationMembershipForRequest,
	requireActiveOrganization,
	type ActiveOrganization
} from '$features/organization/index.server';
import type { PersonnelScopeEnforcement } from '$features/personnel/contracts';
import { createSupabaseScopeEnforcementAdapter } from '$features/personnel/index.server';
import type { FeatureKey } from '$lib/access/featureSwitches';
import { getOrLoadRequestMembership } from '$lib/access/index.server';
import { projectOrganizationAccessGrant } from '$lib/access/memberAccessProjection';
import type { OrganizationAccessGrant } from '$lib/access/memberAccessShape';
import type { BatchAuditPort } from '$lib/audit/contracts';
import { createSupabaseAuditAdapter, getRequestInfo } from '$lib/audit/index.server';
import type { SupabaseClient } from '$lib/server/database';

export interface AdmittedOrganizationRequest {
	readonly auth: OrganizationAccessGrant;
	readonly audit: BatchAuditPort;
	readonly supabase: SupabaseClient;
	readonly session: Session | null;
	readonly scope: PersonnelScopeEnforcement;
	readonly disabledFeatures: readonly FeatureKey[];
}

export type RequestContextBuilder<TContext> = (request: AdmittedOrganizationRequest) => TContext;

export function getAdmittedRequestClient(locals: App.Locals): { supabase: SupabaseClient; userId: string } {
	if (!locals.actor) throw error(401, 'Unauthorized');
	return { supabase: locals.supabase, userId: locals.actor.userId };
}

async function createOrganizationRequest(
	locals: App.Locals,
	supabase: SupabaseClient,
	userId: string,
	organization: ActiveOrganization,
	audit: BatchAuditPort
): Promise<AdmittedOrganizationRequest> {
	const orgId = organization.id;
	const membership = await getOrLoadRequestMembership(locals, userId, orgId, () =>
		readOrganizationMembershipForRequest(supabase, userId, orgId)
	);
	const auth = projectOrganizationAccessGrant(membership, userId, orgId, organization);
	return {
		auth,
		audit,
		supabase,
		session: locals.session,
		scope: createSupabaseScopeEnforcementAdapter({ supabase, orgId, scopeSet: auth.scopeSet }),
		disabledFeatures: organization.disabledFeatures
	};
}

export async function buildRouteRequest(event: RequestEvent): Promise<AdmittedOrganizationRequest> {
	const { supabase, userId } = getAdmittedRequestClient(event.locals);
	const organization = await requireActiveOrganization(event.locals, event.params.orgId as string);
	return createOrganizationRequest(
		event.locals,
		supabase,
		userId,
		organization,
		createSupabaseAuditAdapter(organization.id, getRequestInfo(event))
	);
}

export async function buildLayoutRequest(
	locals: App.Locals,
	orgId: string,
	auditEvent?: Pick<RequestEvent, 'getClientAddress' | 'request' | 'locals'>
): Promise<AdmittedOrganizationRequest> {
	const { supabase, userId } = getAdmittedRequestClient(locals);
	const organization = await requireActiveOrganization(locals, orgId);
	const audit = auditEvent
		? createSupabaseAuditAdapter(organization.id, getRequestInfo(auditEvent))
		: { async log() {}, async logMany() {} };
	return createOrganizationRequest(locals, supabase, userId, organization, audit);
}

export function createRequestActorContext(request: AdmittedOrganizationRequest) {
	return { auth: request.auth, audit: request.audit };
}

export function createRequestEmptyContext(_request: AdmittedOrganizationRequest) {
	return {};
}
