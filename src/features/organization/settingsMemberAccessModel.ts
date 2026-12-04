import type { CapabilityMap, MembershipRole, MemberPreset, ScopeSet } from '$lib/access/memberAccessShape';
import type { OrganizationGovernancePolicyAction } from '$lib/access/policyEvaluator';

export type OrganizationGovernanceActionId = OrganizationGovernancePolicyAction['id'];

export interface SettingsAccessShape {
	memberPreset: MemberPreset;
	capabilityMap: CapabilityMap;
	scopeSet: ScopeSet;
	organizationGovernanceActions: OrganizationGovernanceActionId[];
}

export interface SettingsMemberAccessRow {
	id: string;
	organizationId: string;
	userId: string;
	email?: string;
	membershipRole: MembershipRole;
	createdAt: string;
	access: SettingsAccessShape;
	storedLevels: CapabilityMap;
}

export interface SettingsInvitationAccessRow {
	id: string;
	email: string;
	status: string;
	membershipRole: MembershipRole;
	createdAt: string;
	expiresAt?: string;
	acceptedAt?: string;
	declinedAt?: string;
	revokedAt?: string;
	expiredAt?: string;
	blockedAt?: string;
	access: SettingsAccessShape;
}

export function reinvitableInvitationIds(
	history: readonly { id: string; email: string; lifecycleStatus: string }[],
	waitingEmails: readonly string[]
): string[] {
	const seen = new Set(waitingEmails.map((email) => email.toLowerCase()));
	return history.flatMap(({ id, email, lifecycleStatus }) => {
		const key = email.toLowerCase();
		if (seen.has(key)) return [];
		seen.add(key);
		return lifecycleStatus === 'expired' ? [id] : [];
	});
}
