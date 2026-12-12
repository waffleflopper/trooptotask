import type { OrganizationAccessGrant } from '$lib/access/memberAccessShape';
import { evaluatePolicyDecision, POLICY_ACTION_CATALOG } from '$lib/access/policyEvaluator';
import { buildLayoutRequest } from '$lib/server/adapters/admission.server';
import { createOrganizationInvitationSetupStateLookup } from '$lib/server/adapters/organizationRequestContexts.server';
import { createRequestGroupContext } from '$lib/server/adapters/personnelRequestContexts.server';
import { keepStreamedRejectionObserved } from '$lib/server/adapters/streamedWorkspace';
import {
	createSupabaseOrganizationSettingsReader,
	loadPendingInvitationsSettings
} from '$features/organization/index.server';
import type { SetupTeamData } from '$features/organization/contracts';
import { listScopeGroups } from '$features/personnel/index.server';

type SetupTeamContext = Parameters<typeof loadPendingInvitationsSettings>[0] &
	Parameters<typeof listScopeGroups>[0] & {
		auth: Pick<OrganizationAccessGrant, 'role' | 'userId' | 'capabilityMap' | 'scopeSet'>;
	};

export async function readSetupTeam(ctx: SetupTeamContext): Promise<SetupTeamData> {
	const canInvite = evaluatePolicyDecision({
		decisionKind: 'server-authoritative',
		actor: { membershipRole: ctx.auth.role, userId: ctx.auth.userId },
		action: POLICY_ACTION_CATALOG.organization.inviteMember,
		capabilityMap: ctx.auth.capabilityMap,
		scopeSet: ctx.auth.scopeSet,
		resource: { kind: 'organization' }
	}).allowed;
	const isOwner = ctx.auth.role === 'owner';
	if (!canInvite) return { canInvite, isOwner, groups: [], invitations: [] };
	const { groups, invitations } = await loadPendingInvitationsSettings(ctx, { groups: listScopeGroups(ctx) });
	return { canInvite, isOwner, groups, invitations };
}

export function loadSetupTeam(event: { locals: App.Locals; params: { orgId: string } }): Promise<SetupTeamData> {
	return keepStreamedRejectionObserved(
		buildLayoutRequest(event.locals, event.params.orgId).then((request) =>
			readSetupTeam({
				...createRequestGroupContext(request),
				disabledFeatures: request.disabledFeatures,
				organizationSettings: createSupabaseOrganizationSettingsReader(request.supabase),
				organizationInvitationSetupStateLookup: createOrganizationInvitationSetupStateLookup()
			})
		)
	);
}
