import { fail } from '$lib/errors';
import { POLICY_ACTION_CATALOG } from '$lib/access/policyEvaluator';
import {
	defaultMemberAccessForRole,
	keepStoredLanes,
	memberAccessCommandToStorage,
	type EditableMembershipRole,
	type TargetMemberAccessCommand
} from '$lib/access/memberAccessCommands';
import { disabledFeatureLanes } from '$lib/access/featureSwitches';
import type { OrganizationFeatureSwitches } from '$lib/access/memberAccessProjection';
import {
	denyPolicyDecision,
	evaluateAuthoritativePolicyDecision,
	policyDenialAuditDetails,
	requireGovernancePolicy
} from '$lib/access/index.server';
import {
	ORGANIZATION_MEMBER_REMOVE_HIGH_PRIVILEGE_ACTION,
	ORGANIZATION_MEMBER_UPDATE_HIGH_PRIVILEGE_ACTION
} from '$features/identity/contracts';
import { parseUserProfileForm } from '$features/identity/index.server';
import { maskEmail } from '$lib/audit/index.server';
import { validateUUID } from '$lib/server/validation';
import {
	authorizeMemberManagementSensitiveAction,
	requireOrganizationGroups,
	isHighPrivilegeAccess,
	requireActorUserId,
	type OrganizationSettingsMemberManagementPorts
} from './memberManagementGuards.server';

interface RemoveOrganizationMemberInput {
	membershipId: string;
	actorEmail?: string | null;
}

interface LeaveOrganizationInput {
	membershipId: string;
	confirmation: string;
	actorEmail?: string | null;
}

interface SetOrganizationMemberNameInput {
	membershipId: string;
	rank: unknown;
	firstName: unknown;
	lastName: unknown;
	allowedRanks: readonly string[];
}

interface UpdateOrganizationMemberAccessInput {
	membershipId: string;
	membershipRole: EditableMembershipRole;
	memberAccess?: TargetMemberAccessCommand | null;
	actorEmail?: string | null;
}

export async function removeOrganizationMember(
	ports: OrganizationSettingsMemberManagementPorts,
	input: RemoveOrganizationMemberInput
): Promise<{ success: true }> {
	await requireGovernancePolicy(ports, POLICY_ACTION_CATALOG.organization.removeMember);

	if (!validateUUID(input.membershipId)) {
		fail(400, 'Invalid membership ID');
	}

	const actorUserId = requireActorUserId(ports.auth);
	const membership = await ports.settings.findMembershipById(ports.auth.orgId, input.membershipId);
	if (!membership) {
		fail(404, 'Membership not found');
	}

	if (membership?.userId === actorUserId) {
		fail(400, 'You cannot remove yourself from the unit');
	}

	if (membership?.role === 'owner') {
		fail(400, 'Cannot remove the unit owner');
	}
	const expectedRole = requireEditableMembershipRole(membership.role);
	if (membership.role === 'admin') {
		await requireGovernancePolicy(ports, POLICY_ACTION_CATALOG.organization.updateAdminAccess);
	}
	const removesHighPrivilegeMember = isHighPrivilegeAccess(membership?.role, membership?.canManageMembers);
	if (removesHighPrivilegeMember)
		await authorizeMemberManagementSensitiveAction(ports, {
			action: ORGANIZATION_MEMBER_REMOVE_HIGH_PRIVILEGE_ACTION,
			deniedAuditAction: 'member.high_privilege_remove_authorization_denied',
			targetId: input.membershipId,
			targetType: 'organization_membership',
			details: {
				membershipId: input.membershipId,
				targetRole: membership?.role ?? null,
				targetCanManageMembers: membership?.canManageMembers ?? null
			}
		});

	const errorMessage = await ports.settings.removeMembership(ports.auth.orgId, input.membershipId, expectedRole);
	if (errorMessage) {
		fail(500, errorMessage);
	}

	await ports.audit.log({
		action: 'member.removed',
		resourceType: 'organization',
		resourceId: input.membershipId,
		record: membership.email ? maskEmail(membership.email) : 'a member',
		details: {}
	});

	if (membership?.userId) {
		const orgName = (await ports.settings.getOrganizationName(ports.auth.orgId)) ?? 'the unit';

		await ports.notifications.notifyUser(ports.auth.orgId, membership.userId, {
			type: 'member_removed',
			title: 'Removed from Unit',
			message: `You have been removed from "${orgName}".`
		});

		await ports.notifications.notifyAdmins(ports.auth.orgId, actorUserId, {
			type: 'member_removed',
			title: 'Member Removed',
			message: `"${input.actorEmail ?? ''}" removed "${membership.email ?? ''}" from the unit.`,
			link: `/org/${ports.auth.orgId}/settings/general`
		});
	}

	return { success: true };
}

export async function leaveOrganization(
	ports: OrganizationSettingsMemberManagementPorts,
	input: LeaveOrganizationInput
): Promise<{ success: true }> {
	if (input.confirmation !== 'YES') {
		fail(400, 'Type YES to confirm leaving the unit');
	}

	if (!validateUUID(input.membershipId)) {
		fail(400, 'Invalid membership ID');
	}

	const actorUserId = requireActorUserId(ports.auth);
	const membership = await ports.settings.findMembershipById(ports.auth.orgId, input.membershipId);

	await requireIdentityPolicy(ports, membership?.userId ?? null);

	if (membership?.role === 'owner') {
		fail(400, 'Unit owners must transfer ownership before leaving the unit');
	}
	const expectedRole = requireEditableMembershipRole(membership?.role);

	const errorMessage = await ports.settings.removeMembership(ports.auth.orgId, input.membershipId, expectedRole);
	if (errorMessage) {
		fail(500, errorMessage);
	}

	await ports.audit.log({
		action: 'member.left',
		resourceType: 'organization',
		resourceId: input.membershipId,
		details: {}
	});

	const orgName = (await ports.settings.getOrganizationName(ports.auth.orgId)) ?? 'the unit';
	await ports.notifications.notifyAdmins(ports.auth.orgId, actorUserId, {
		type: 'member_left',
		title: 'Member Left Unit',
		message: `"${input.actorEmail ?? ''}" left "${orgName}".`,
		link: `/org/${ports.auth.orgId}/settings/general`
	});

	return { success: true };
}

export async function updateOrganizationMemberAccess(
	ports: OrganizationSettingsMemberManagementPorts & OrganizationFeatureSwitches,
	input: UpdateOrganizationMemberAccessInput
): Promise<{ accessSuccess: true }> {
	if (!validateUUID(input.membershipId)) {
		fail(400, 'Invalid membership ID');
	}

	const actorUserId = requireActorUserId(ports.auth);
	const targetMembership = await ports.settings.findMembershipById(ports.auth.orgId, input.membershipId);

	if (!targetMembership) {
		fail(404, 'Membership not found');
	}

	if (targetMembership?.role === 'owner') {
		fail(400, 'Cannot modify owner access');
	}
	const expectedRole = requireEditableMembershipRole(targetMembership.role);

	const updatesAdminRole = input.membershipRole === 'admin' || targetMembership?.role === 'admin';
	if (updatesAdminRole) {
		await requireGovernancePolicy(ports, POLICY_ACTION_CATALOG.organization.updateAdminAccess);
	} else {
		await requireGovernancePolicy(ports, POLICY_ACTION_CATALOG.organization.updateMemberAccess);
	}

	const requestedAccess =
		input.memberAccess ?? (input.membershipRole === 'admin' ? defaultMemberAccessForRole('admin') : null);
	const accessCommand = memberAccessCommandToStorage({
		membershipRole: input.membershipRole,
		memberAccess:
			requestedAccess &&
			keepStoredLanes(requestedAccess, targetMembership.storedLevels, disabledFeatureLanes(ports.disabledFeatures))
	});
	const groupNames = await requireOrganizationGroups(ports, accessCommand.accessScopeGroupIds);
	const updatesHighPrivilegeAccess =
		isHighPrivilegeAccess(targetMembership?.role, targetMembership?.canManageMembers) ||
		isHighPrivilegeAccess(accessCommand.role, false);
	if (updatesHighPrivilegeAccess)
		await authorizeMemberManagementSensitiveAction(ports, {
			action: ORGANIZATION_MEMBER_UPDATE_HIGH_PRIVILEGE_ACTION,
			deniedAuditAction: 'member.high_privilege_update_authorization_denied',
			targetId: input.membershipId,
			targetType: 'organization_membership',
			details: {
				membershipId: input.membershipId,
				currentRole: targetMembership?.role ?? null,
				targetRole: accessCommand.role,
				currentCanManageMembers: targetMembership?.canManageMembers ?? null,
				targetCanManageMembers: accessCommand.role === 'admin'
			}
		});

	const errorMessage = await ports.settings.updateMembership({
		organizationId: ports.auth.orgId,
		membershipId: input.membershipId,
		expectedRole,
		role: accessCommand.role,
		memberPreset: accessCommand.memberPreset,
		capabilityOverrides: accessCommand.capabilityOverrides,
		accessScopeKind: accessCommand.accessScopeKind,
		accessScopeGroupIds: accessCommand.accessScopeGroupIds
	});

	if (errorMessage) {
		fail(500, errorMessage);
	}

	await ports.audit.log({
		action: 'member.access_changed',
		resourceType: 'organization',
		resourceId: input.membershipId,
		record: targetMembership.email ? maskEmail(targetMembership.email) : 'a member',
		details: {
			role: accessCommand.role,
			preset: accessCommand.memberPreset,
			scope: accessCommand.accessScopeKind,
			groups: groupNames,
			capabilities: accessCommand.capabilityOverrides
		},
		severity: 'warning'
	});

	if (targetMembership?.userId && targetMembership.userId !== actorUserId) {
		const orgName = (await ports.settings.getOrganizationName(ports.auth.orgId)) ?? 'the unit';

		if (targetMembership.role !== accessCommand.role) {
			await ports.notifications.notifyUser(ports.auth.orgId, targetMembership.userId, {
				type: 'member_role_changed',
				title: 'Role Updated',
				message: `Your role in "${orgName}" has been changed to ${accessCommand.role}.`
			});
		} else {
			await ports.notifications.notifyUser(ports.auth.orgId, targetMembership.userId, {
				type: 'member_access_changed',
				title: 'Access Updated',
				message: `Your access in "${orgName}" has been updated.`
			});
		}
	}

	return { accessSuccess: true };
}

const MEMBER_NAME_FAILURES = {
	denied: [403, 'Only a unit owner or admin can set a member name'],
	not_found: [404, 'Membership not found'],
	invalid: [400, 'Enter a valid rank, first name and last name'],
	error: [500, 'Member name could not be saved']
} as const;

export async function setOrganizationMemberName(
	ports: OrganizationSettingsMemberManagementPorts,
	input: SetOrganizationMemberNameInput
): Promise<{ nameSuccess: true; nameMembershipId: string }> {
	await requireGovernancePolicy(ports, POLICY_ACTION_CATALOG.organization.updateMemberName);

	if (!validateUUID(input.membershipId)) {
		fail(400, 'Invalid membership ID');
	}
	const name = parseUserProfileForm(
		{ firstName: input.firstName, lastName: input.lastName, rank: input.rank },
		input.allowedRanks
	);
	if ('error' in name) {
		fail(400, name.error);
	}

	const membership = await ports.settings.findMembershipById(ports.auth.orgId, input.membershipId);
	if (!membership?.userId) {
		fail(404, 'Membership not found');
	}

	const result = await ports.settings.setMemberName({
		organizationId: ports.auth.orgId,
		userId: membership.userId,
		rank: name.rank,
		firstName: name.firstName,
		lastName: name.lastName
	});
	if (result.status === 'failed') {
		const [status, message] = MEMBER_NAME_FAILURES[result.reason];
		fail(status, message, { publicMessage: true });
	}
	if (
		result.userId !== membership.userId ||
		result.saved.rank !== name.rank ||
		result.saved.firstName !== name.firstName ||
		result.saved.lastName !== name.lastName
	) {
		fail(500, 'Unable to confirm member name save');
	}

	await ports.audit.log({
		action: 'member.name_changed',
		resourceType: 'organization',
		resourceId: input.membershipId,
		record: membership.email ? maskEmail(membership.email) : 'a member',
		details: { before: result.previous, after: result.saved }
	});

	return { nameSuccess: true, nameMembershipId: input.membershipId };
}

function requireEditableMembershipRole(role: unknown): EditableMembershipRole {
	if (role !== 'member' && role !== 'admin') {
		fail(500, 'Membership role could not be verified');
	}
	return role;
}

async function requireIdentityPolicy(
	ports: OrganizationSettingsMemberManagementPorts,
	resourceUserId: string | null
): Promise<void> {
	const decision = await evaluateAuthoritativePolicyDecision(
		ports,
		POLICY_ACTION_CATALOG.identity.leaveOrganization,
		resourceUserId ? { kind: 'user', userId: resourceUserId } : { kind: 'unscoped' }
	);

	if (decision.allowed) {
		return;
	}

	await denyPolicyDecision({
		audit: ports.audit,
		decision,
		resourceType: 'organization',
		details: policyDenialAuditDetails(decision),
		message: 'You can only leave units for your own account'
	});
}
