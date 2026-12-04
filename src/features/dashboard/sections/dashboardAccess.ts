import type { ClientAccess } from '$lib/access/clientAccess';
import { POLICY_ACTION_CATALOG, type FeatureLanePolicyAction, type PolicyResource } from '$lib/access/policyEvaluator';
import { scopeSetResourceForGroupId } from '$lib/access/scopeSetAccess';

export interface DashboardAccess {
	readonly can: (action: FeatureLanePolicyAction, resource?: PolicyResource) => boolean;
	readonly isPrivileged: boolean;
}

export function createDashboardAccess(
	policy: Pick<ClientAccess, 'affordanceForFeatureAction'> & { readonly isPrivileged: boolean }
): DashboardAccess {
	return {
		can: (action, resource = { kind: 'unscoped' }) => policy.affordanceForFeatureAction(action, resource).allowed,
		get isPrivileged() {
			return policy.isPrivileged;
		}
	};
}

export function personnelResource(person: { readonly groupId?: string | null }): PolicyResource {
	return scopeSetResourceForGroupId(person.groupId);
}

export function actionablePersonnel<P extends { readonly groupId?: string | null }>(
	personnel: readonly P[],
	access: DashboardAccess,
	action: FeatureLanePolicyAction
): P[] {
	return personnel.filter((person) => access.can(action, personnelResource(person)));
}

export function seesCalendar(access: DashboardAccess): boolean {
	return access.can(POLICY_ACTION_CATALOG.calendar.viewAvailability);
}
