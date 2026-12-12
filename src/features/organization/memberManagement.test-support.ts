import { TARGET_MEMBER_PRESET_CAPABILITIES } from '$lib/access/memberAccessShape';
import { AUTH_WORKFLOW_NOW } from './authWorkflowFixtures.test-support';
import type {
	AccountSetupLinkRecord,
	AuthEmailOutboxRecord,
	CreateAccountSetupLinkResult,
	SendAccountSetupOutboxDeliveryResult
} from '$features/identity/index.server';
import { inviteOrganizationMembers as inviteOrganizationMembersUseCase } from './invitationManagement.server';
import {
	type OrganizationInvitationAccessRequestBridgeInput,
	type OrganizationInvitationCreateInput,
	type OrganizationMembershipUpdateInput,
	type OrganizationMemberNameWriteResult,
	type OrganizationSettingsMemberManagementPort
} from './memberManagementGuards.server';

export const INVITE_ORIGIN = 'https://trooptotask.test';

export function setupLinkRecord(overrides: Partial<AccountSetupLinkRecord> = {}): AccountSetupLinkRecord {
	return {
		id: 'setup-link-1',
		accessRequestId: 'access-request-1',
		tokenHash: 'synthetic-hash',
		expiresAt: new Date('2026-06-05T12:00:00.000Z'),
		createdAt: AUTH_WORKFLOW_NOW,
		claimedAt: null,
		failedAt: null,
		failureReason: null,
		usedAt: null,
		revokedAt: null,
		revocationReason: null,
		...overrides
	};
}

export function setupOutboxRecord(input: SetupDeliveryInput): AuthEmailOutboxRecord {
	return {
		id: 'outbox-1',
		accessRequestId: input.accessRequestId,
		setupLinkId: input.setupLinkId,
		recipient: input.email,
		purpose: 'account_setup',
		status: 'pending',
		attemptCount: 0,
		lastError: null,
		createdAt: AUTH_WORKFLOW_NOW,
		updatedAt: AUTH_WORKFLOW_NOW,
		sentAt: null
	};
}

export function createAccountSetupIssuancePorts(
	options: {
		createResult?: CreateAccountSetupLinkResult;
		createError?: unknown;
		revokedLinkIds?: string[];
		deliveryStatus?: 'sent' | 'failed';
	} = {}
): {
	setupLinks: { createForAccessRequest(accessRequestId: string): Promise<CreateAccountSetupLinkResult> };
	setupDelivery: { send(input: SetupDeliveryInput): Promise<SendAccountSetupOutboxDeliveryResult> };
	setupLinkRequests: string[];
	setupDeliveries: SetupDeliveryInput[];
} {
	const setupLinkRequests: string[] = [];
	const setupDeliveries: SetupDeliveryInput[] = [];

	return {
		setupLinkRequests,
		setupDeliveries,
		setupLinks: {
			async createForAccessRequest(accessRequestId) {
				setupLinkRequests.push(accessRequestId);
				if (options.createError) throw options.createError;
				return (
					options.createResult ?? {
						status: 'created',
						accessRequestId,
						rawToken: 'raw-setup-token',
						setupPath: '/auth/setup-account?token=raw-setup-token',
						expiresAt: new Date('2026-06-05T12:00:00.000Z'),
						link: setupLinkRecord({ accessRequestId }),
						revokedLinkIds: options.revokedLinkIds ?? []
					}
				);
			}
		},
		setupDelivery: {
			async send(input) {
				setupDeliveries.push(input);
				const outbox = setupOutboxRecord(input);
				return options.deliveryStatus === 'failed'
					? { status: 'failed', outbox, error: 'setup email provider unavailable' }
					: { status: 'sent', outbox: { ...outbox, status: 'sent' } };
			}
		}
	};
}

export interface SetupDeliveryInput {
	accessRequestId: string;
	setupLinkId: string;
	email: string;
	setupUrl: string;
	expiresAt: Date;
}

export function createOrganizationSettingsMemberManagementPort(
	options: {
		pendingEmails?: string[];
		createInvitationError?: string | null;
		existingUserAccount?: { id: string; email: string; emailConfirmed?: boolean } | null;
		accessRequestBridgeResult?:
			| { status: 'created' | 'linked' | 'already-linked'; accessRequestId: string }
			| { status: 'invitation-not-pending' }
			| { status: 'failed'; message: string }
			| null;
		revokeInvitationResult?: {
			status: 'revoked' | 'not_found' | 'expired' | 'already_accepted' | 'already_declined' | 'failed';
			email: string | null;
		};
		pendingInvitationById?: { id: string; email: string } | null;
		pendingInvitationByIdStatus?: 'pending' | 'expired';
		pendingInvitationRequiresAccountSetup?: boolean;
		blockInvitationResult?: { status: 'blocked' } | { status: 'not-pending' } | { status: 'failed'; message: string };
		membership?: {
			userId: string | null;
			role: string | null;
			email: string | null;
			canManageMembers?: boolean | null;
		} | null;
		removeMembershipError?: string | null;
		updateMembershipError?: string | null;
		setMemberNameResult?: (sent: {
			userId: string;
			rank: string;
			firstName: string;
			lastName: string;
		}) => OrganizationMemberNameWriteResult;
		orgName?: string | null;
		organizationGroupIds?: string[];
		organizationGroupNames?: Record<string, string>;
	} = {}
): OrganizationSettingsMemberManagementPort & {
	invitationLookups: Array<{ orgId: string; emails: string[] }>;
	createInvitationCalls: number[];
	userAccountLookups: string[];
	createdInvitations: OrganizationInvitationCreateInput[];
	accessRequestBridges: OrganizationInvitationAccessRequestBridgeInput[];
	blockedInvitations: Array<{ organizationId: string; invitationId: string; blockedBy: string; reason: string }>;
	revokedInvitations: Array<{ orgId: string; inviteId: string }>;
	invitationStatuses: Map<string, { email: string; status: 'pending' | 'revoked' }>;
	pendingInvitationByIdLookups: Array<{ orgId: string; inviteId: string }>;
	membershipLookups: Array<{ orgId: string; membershipId: string }>;
	removedMemberships: Array<{ orgId: string; membershipId: string }>;
	updatedMemberships: OrganizationMembershipUpdateInput[];
	namedMembers: Array<{ organizationId: string; userId: string; rank: string; firstName: string; lastName: string }>;
} {
	const invitationLookups: Array<{ orgId: string; emails: string[] }> = [];
	const createInvitationCalls: number[] = [];
	const userAccountLookups: string[] = [];
	const createdInvitations: OrganizationInvitationCreateInput[] = [];
	const accessRequestBridges: OrganizationInvitationAccessRequestBridgeInput[] = [];
	const blockedInvitations: Array<{ organizationId: string; invitationId: string; blockedBy: string; reason: string }> =
		[];
	const revokedInvitations: Array<{ orgId: string; inviteId: string }> = [];
	const invitationStatuses = new Map<string, { email: string; status: 'pending' | 'revoked' }>();
	const pendingInvitationByIdLookups: Array<{ orgId: string; inviteId: string }> = [];
	const membershipLookups: Array<{ orgId: string; membershipId: string }> = [];
	const removedMemberships: Array<{ orgId: string; membershipId: string }> = [];
	const updatedMemberships: OrganizationMembershipUpdateInput[] = [];
	const namedMembers: Array<{
		organizationId: string;
		userId: string;
		rank: string;
		firstName: string;
		lastName: string;
	}> = [];

	return {
		namedMembers,
		invitationLookups,
		createInvitationCalls,
		userAccountLookups,
		createdInvitations,
		accessRequestBridges,
		blockedInvitations,
		revokedInvitations,
		invitationStatuses,
		pendingInvitationByIdLookups,
		membershipLookups,
		removedMemberships,
		updatedMemberships,
		async findPendingInvitationEmails(orgId, emails) {
			invitationLookups.push({ orgId, emails });
			const pending = new Set(options.pendingEmails);
			for (const row of invitationStatuses.values()) if (row.status === 'pending') pending.add(row.email);
			return emails.filter((email) => pending.has(email));
		},
		async findPendingInvitationById(orgId, inviteId) {
			pendingInvitationByIdLookups.push({ orgId, inviteId });
			const invitation =
				options.pendingInvitationById === undefined
					? { id: inviteId, email: 'invitee@example.com' }
					: options.pendingInvitationById;
			return invitation
				? {
						...invitation,
						status: options.pendingInvitationByIdStatus ?? 'pending',
						requiresAccountSetup: options.pendingInvitationRequiresAccountSetup ?? false
					}
				: null;
		},
		async findUserAccountByEmail(email) {
			userAccountLookups.push(email);
			return options.existingUserAccount === undefined ? { id: 'user-1', email } : options.existingUserAccount;
		},
		async createInvitations(inputs) {
			createInvitationCalls.push(inputs.length);
			createdInvitations.push(...inputs);
			return inputs.map((input, index) => {
				if (options.createInvitationError) return { status: 'failed', message: options.createInvitationError };
				const invitationId = index === 0 ? 'invite-created' : `invite-created-${input.email}`;
				invitationStatuses.set(invitationId, { email: input.email, status: 'pending' });
				return { status: 'created', invitationId, createdAt: '2026-05-22T12:00:00.000Z' };
			});
		},
		async createOrLinkApprovedAccessRequestForInvitation(input) {
			accessRequestBridges.push(input);
			return options.accessRequestBridgeResult ?? { status: 'created', accessRequestId: 'access-request-1' };
		},
		async blockInvitationAfterAccessRequestBridgeFailure(input) {
			blockedInvitations.push(input);
			return options.blockInvitationResult ?? { status: 'blocked' };
		},
		async revokeInvitation(orgId, inviteId) {
			revokedInvitations.push({ orgId, inviteId });
			const result = options.revokeInvitationResult ?? { status: 'revoked', email: 'invitee@example.com' };
			const row = invitationStatuses.get(inviteId);
			if (row && result.status === 'revoked') row.status = 'revoked';
			return result;
		},
		async findMembershipById(orgId, membershipId) {
			membershipLookups.push({ orgId, membershipId });
			return options.membership
				? {
						...options.membership,
						canManageMembers: options.membership.canManageMembers ?? null,
						storedLevels: TARGET_MEMBER_PRESET_CAPABILITIES.editor
					}
				: null;
		},
		async removeMembership(orgId, membershipId) {
			removedMemberships.push({ orgId, membershipId });
			return options.removeMembershipError ?? null;
		},
		async updateMembership(input) {
			updatedMemberships.push(input);
			return options.updateMembershipError ?? null;
		},
		async setMemberName(input) {
			namedMembers.push(input);
			const none = { rank: null, firstName: null, lastName: null };
			return (
				options.setMemberNameResult?.(input) ?? {
					status: 'saved',
					userId: input.userId,
					previous: none,
					saved: { rank: input.rank, firstName: input.firstName, lastName: input.lastName }
				}
			);
		},
		async getOrganizationName() {
			return options.orgName ?? null;
		},
		async findOrganizationGroups(_orgId, groupIds) {
			const known = options.organizationGroupIds;
			return (known ? groupIds.filter((id) => known.includes(id)) : groupIds).map((id) => ({
				id,
				name: options.organizationGroupNames?.[id] ?? id
			}));
		}
	};
}

type InvitePorts = Parameters<typeof inviteOrganizationMembersUseCase>[0];

export const inviteOrganizationMembers = (
	ports: Omit<InvitePorts, 'setupLinks' | 'setupDelivery'> & Partial<Pick<InvitePorts, 'setupLinks' | 'setupDelivery'>>,
	input: Parameters<typeof inviteOrganizationMembersUseCase>[1]
) =>
	inviteOrganizationMembersUseCase(
		{
			...createAccountSetupIssuancePorts(),
			...ports
		},
		{ origin: INVITE_ORIGIN, ...input }
	);

export const ORGANIZATION_GROUP_ID = '22222222-2222-4222-8222-222222222222';
export const FOREIGN_GROUP_ID = '33333333-3333-4333-8333-333333333333';
