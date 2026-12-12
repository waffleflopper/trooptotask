import type { PolicyAuditSink } from '$lib/access/policyAuditSink';
import { fail } from '$lib/errors';
import type { NotificationDeliveryPort } from '$features/notifications/contracts';
import type { EditableMembershipRole } from '$lib/access/memberAccessCommands';
import type {
	CapabilityMap,
	CapabilityOverrideMap,
	OrganizationAccessGrant,
	StoredMemberPreset
} from '$lib/access/memberAccessShape';
import type { SensitiveAction, SensitiveActionAuthorizer, SensitiveActionDecision } from '$features/identity/contracts';
import { sensitiveActionDecisionAuditDetails, throwSensitiveActionFailure } from '$features/identity/index.server';
import type { OrganizationInvitationRateLimiter } from './invitationRateLimit.server';

export interface OrganizationInvitationCreateInput {
	organizationId: string;
	email: string;
	invitedBy: string;
	role: EditableMembershipRole;
	memberPreset: StoredMemberPreset;
	capabilityOverrides: CapabilityOverrideMap;
	accessScopeKind: 'organization' | 'groups';
	accessScopeGroupIds: string[];
}

export type OrganizationInvitationCreateResult =
	| { status: 'created'; invitationId: string; createdAt: string }
	| { status: 'failed'; message: string };

export type OrganizationInvitationAccessRequestBridgeResult =
	| { status: 'created'; accessRequestId: string }
	| { status: 'linked'; accessRequestId: string }
	| { status: 'already-linked'; accessRequestId: string }
	| { status: 'invitation-not-pending' }
	| { status: 'failed'; message: string };

export interface OrganizationInvitationAccessRequestBridgeInput {
	organizationId: string;
	invitationId: string;
	email: string;
	invitedBy: string;
	invitedAt: string;
	role: EditableMembershipRole;
	memberPreset: StoredMemberPreset;
	capabilityOverrides: CapabilityOverrideMap;
	accessScopeKind: 'organization' | 'groups';
	accessScopeGroupIds: string[];
}

export interface OrganizationInvitationResendLookupResult {
	id: string;
	email: string;
	status: 'pending' | 'expired';
	requiresAccountSetup: boolean;
}

export interface OrganizationMembershipUpdateInput {
	organizationId: string;
	membershipId: string;
	expectedRole: EditableMembershipRole;
	role: 'admin' | 'member';
	memberPreset: StoredMemberPreset;
	capabilityOverrides: CapabilityOverrideMap;
	accessScopeKind: 'organization' | 'groups';
	accessScopeGroupIds: string[];
}

interface OrganizationMembershipRecord {
	userId: string | null;
	role: string | null;
	email: string | null;
	canManageMembers: boolean | null;
	storedLevels: CapabilityMap;
}

export type OrganizationInvitationRevokeStatus =
	| 'revoked'
	| 'not_found'
	| 'expired'
	| 'already_accepted'
	| 'already_declined'
	| 'failed';

export interface OrganizationInvitationRevokeResult {
	status: OrganizationInvitationRevokeStatus;
	email: string | null;
}

export interface OrganizationMemberNameValues {
	rank: string | null;
	firstName: string | null;
	lastName: string | null;
}

export type OrganizationMemberNameWriteResult =
	| { status: 'saved'; userId: string; previous: OrganizationMemberNameValues; saved: OrganizationMemberNameValues }
	| { status: 'failed'; reason: 'denied' | 'not_found' | 'invalid' | 'error' };

export interface OrganizationInvitationDeliveryPort {
	sendInvitationEmail(input: {
		organizationId: string;
		invitationId: string;
		email: string;
		organizationName: string;
		invitedByEmail: string | null;
		origin: string;
		requiresAccountSetup: boolean;
		requiresAccessRequest?: boolean;
	}): Promise<
		| { status: 'sent'; outbox: { id: string } }
		| { status: 'failed' | 'sent_recording_failed'; outbox: { id: string }; error: string }
	>;
}

export interface OrganizationSettingsMemberManagementPort {
	findPendingInvitationEmails(orgId: string, emails: string[]): Promise<string[]>;
	findPendingInvitationById(orgId: string, inviteId: string): Promise<OrganizationInvitationResendLookupResult | null>;
	findUserAccountByEmail(email: string): Promise<{ id: string; email: string; emailConfirmed?: boolean } | null>;
	createInvitations(inputs: OrganizationInvitationCreateInput[]): Promise<OrganizationInvitationCreateResult[]>;
	createOrLinkApprovedAccessRequestForInvitation(
		input: OrganizationInvitationAccessRequestBridgeInput
	): Promise<OrganizationInvitationAccessRequestBridgeResult>;
	blockInvitationAfterAccessRequestBridgeFailure(input: {
		organizationId: string;
		invitationId: string;
		blockedBy: string;
		reason: string;
	}): Promise<{ status: 'blocked' } | { status: 'not-pending' } | { status: 'failed'; message: string }>;
	revokeInvitation(orgId: string, inviteId: string): Promise<OrganizationInvitationRevokeResult>;
	findMembershipById(orgId: string, membershipId: string): Promise<OrganizationMembershipRecord | null>;
	removeMembership(orgId: string, membershipId: string, expectedRole: EditableMembershipRole): Promise<string | null>;
	updateMembership(input: OrganizationMembershipUpdateInput): Promise<string | null>;
	setMemberName(input: {
		organizationId: string;
		userId: string;
		rank: string;
		firstName: string;
		lastName: string;
	}): Promise<OrganizationMemberNameWriteResult>;
	getOrganizationName(orgId: string): Promise<string | null>;
	findOrganizationGroups(orgId: string, groupIds: string[]): Promise<Array<{ id: string; name: string }>>;
}

export interface OrganizationSettingsMemberManagementPorts {
	auth: OrganizationAccessGrant;
	audit: PolicyAuditSink;
	notifications: NotificationDeliveryPort;

	settings: OrganizationSettingsMemberManagementPort;
	invitationDelivery?: OrganizationInvitationDeliveryPort;
	invitationRateLimiter?: OrganizationInvitationRateLimiter;
	sensitiveActionAuthorizer?: SensitiveActionAuthorizer;
}

export async function authorizeMemberManagementSensitiveAction(
	ports: OrganizationSettingsMemberManagementPorts,
	input: {
		action: SensitiveAction;
		deniedAuditAction: string;
		targetId: string;
		targetType: string;
		details?: Record<string, unknown>;
	}
): Promise<SensitiveActionDecision> {
	const target = { type: input.targetType, id: input.targetId };
	if (!ports.sensitiveActionAuthorizer) {
		fail(500, 'Sensitive action authorization is not configured');
	}

	const decision = await ports.sensitiveActionAuthorizer.authorize({
		action: input.action,
		actorUserId: ports.auth.userId,
		target
	});
	if (!decision.allowed) {
		await auditDeniedSensitiveAction(ports, input.deniedAuditAction, decision, input.details);
		throwSensitiveActionFailure(decision);
	}

	return decision;
}

async function auditDeniedSensitiveAction(
	ports: Pick<OrganizationSettingsMemberManagementPorts, 'audit'>,
	action: string,
	decision: SensitiveActionDecision,
	details: Record<string, unknown> | undefined
): Promise<void> {
	await ports.audit.log({
		action,
		resourceType: 'organization',
		resourceId: decision.target?.id,
		details: {
			...details,
			sensitiveAction: sensitiveActionDecisionAuditDetails(decision)
		},
		severity: 'warning'
	});
}

export async function requireOrganizationGroups(
	ports: OrganizationSettingsMemberManagementPorts,
	groupIds: string[]
): Promise<string[]> {
	if (groupIds.length === 0) return [];
	const found = new Map(
		(await ports.settings.findOrganizationGroups(ports.auth.orgId, groupIds)).map((group) => [group.id, group.name])
	);
	const names = groupIds.map((id) => found.get(id));
	if (names.some((name) => name === undefined)) {
		fail(400, 'Select groups from this unit');
	}
	return names as string[];
}

export function isHighPrivilegeAccess(
	role: string | null | undefined,
	canManageMembers: boolean | null | undefined
): boolean {
	return role === 'owner' || role === 'admin' || canManageMembers === true;
}

export function requireActorUserId(auth: OrganizationAccessGrant): string {
	return auth.userId;
}
