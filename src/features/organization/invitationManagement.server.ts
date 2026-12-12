import { fail, RequestFailure } from '$lib/errors';
import { POLICY_ACTION_CATALOG } from '$lib/access/policyEvaluator';
import {
	memberAccessCommandToStorage,
	type EditableMembershipRole,
	type TargetMemberAccessCommand
} from '$lib/access/memberAccessCommands';
import { requireGovernancePolicy } from '$lib/access/index.server';
import {
	createAccountSetupLinkIssuance,
	redactProviderError,
	type AccountSetupLinkIssuanceCreator,
	type AccountSetupLinkIssuanceDelivery,
	type AccountSetupLinkNotCreatedReason
} from '$features/identity/index.server';
import { ORGANIZATION_MEMBER_INVITE_HIGH_PRIVILEGE_ACTION } from '$features/identity/contracts';
import { maskEmail } from '$lib/audit/index.server';
import {
	organizationInvitationRateLimitAuditDetails,
	organizationInvitationRateLimitMessage,
	type OrganizationInvitationRateLimitAction
} from './invitationRateLimit.server';
import { validateEmail, validateUUID } from '$lib/server/validation';
import { MAX_INVITES_PER_SUBMISSION, parseInviteAddresses, type InviteAddressResult } from './inviteAddresses';
import { sanitizeErrorForLog } from '$lib/utils/logSanitize';
import {
	authorizeMemberManagementSensitiveAction,
	requireOrganizationGroups,
	isHighPrivilegeAccess,
	requireActorUserId,
	type OrganizationInvitationAccessRequestBridgeInput,
	type OrganizationSettingsMemberManagementPorts
} from './memberManagementGuards.server';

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

interface OrganizationInvitationAccountSetupPorts {
	setupLinks: AccountSetupLinkIssuanceCreator;
	setupDelivery: AccountSetupLinkIssuanceDelivery;
}

type InviteOrganizationMemberPorts = OrganizationSettingsMemberManagementPorts &
	OrganizationInvitationAccountSetupPorts;

interface InviteOrganizationMembersInput {
	emails: string;
	membershipRole?: EditableMembershipRole | null;
	memberAccess?: TargetMemberAccessCommand | null;
	actorEmail?: string | null;
	origin?: string | null;
}

interface RevokeOrganizationInvitationInput {
	inviteId: string;
}

interface ResendOrganizationInvitationInput {
	inviteId: string;
	actorEmail?: string | null;
	origin: string;
}

export async function inviteOrganizationMembers(
	ports: InviteOrganizationMemberPorts,
	input: InviteOrganizationMembersInput
): Promise<{
	inviteSuccess: true;
	inviteResults: InviteAddressResult[];
	inviteMessage: string;
}> {
	await requireGovernancePolicy(ports, POLICY_ACTION_CATALOG.organization.inviteMember);
	const membershipRole = input.membershipRole ?? 'member';
	if (membershipRole === 'admin') {
		await requireGovernancePolicy(ports, POLICY_ACTION_CATALOG.organization.updateAdminAccess);
	}

	const actorUserId = requireActorUserId(ports.auth);
	const addresses = parseInviteAddresses(input.emails);
	if (addresses.length === 0) {
		fail(400, 'Enter at least one email address');
	}
	if (addresses.length > MAX_INVITES_PER_SUBMISSION) {
		fail(400, `Invite up to ${MAX_INVITES_PER_SUBMISSION} addresses at a time`);
	}

	const results = new Map<string, InviteAddressResult>();
	const outcome = () => inviteOutcome(addresses, results);
	const valid = addresses.filter((email) => {
		if (validateEmail(email)) return true;
		results.set(email, { email, status: 'failed', message: 'Not a valid email address.' });
		return false;
	});
	if (valid.length === 0) return outcome();

	const accessCommand = memberAccessCommandToStorage({
		membershipRole,
		memberAccess: input.memberAccess
	});
	await requireOrganizationGroups(ports, accessCommand.accessScopeGroupIds);

	if (isHighPrivilegeAccess(accessCommand.role, false))
		await authorizeMemberManagementSensitiveAction(ports, {
			action: ORGANIZATION_MEMBER_INVITE_HIGH_PRIVILEGE_ACTION,
			deniedAuditAction: 'member.high_privilege_invite_authorization_denied',
			targetId: ports.auth.orgId,
			targetType: 'organization',
			details: {
				emails: valid,
				membershipRole: accessCommand.role,
				memberPreset: accessCommand.memberPreset
			}
		});

	const pending = new Set(await ports.settings.findPendingInvitationEmails(ports.auth.orgId, valid));
	for (const email of pending) {
		results.set(email, {
			email,
			status: 'already-invited',
			message: 'Already invited. Resend it from Waiting on them.'
		});
	}

	const recipients = await settleEachAddress(
		valid.filter((email) => !pending.has(email)),
		results,
		async (email) => ({
			email,
			account: await ports.settings.findUserAccountByEmail(email),
			rateLimit: await checkInvitationRateLimit(ports, { action: 'create', actorUserId, email })
		})
	);
	if (recipients.length === 0) return outcome();

	const created = await ports.settings.createInvitations(
		recipients.map(({ email }) => ({
			organizationId: ports.auth.orgId,
			email,
			invitedBy: actorUserId,
			role: accessCommand.role,
			memberPreset: accessCommand.memberPreset,
			capabilityOverrides: accessCommand.capabilityOverrides,
			accessScopeKind: accessCommand.accessScopeKind,
			accessScopeGroupIds: accessCommand.accessScopeGroupIds
		}))
	);
	const invitations = recipients.flatMap((recipient, index) => {
		const result = created[index];
		if (result?.status === 'created') return [{ ...recipient, ...result }];
		console.error('[org-settings-member-management]', {
			status: 'invitation-create-failed',
			organizationId: ports.auth.orgId,
			error: result?.message ?? 'missing create result'
		});
		results.set(recipient.email, { email: recipient.email, status: 'failed', message: ADDRESS_FAILED_MESSAGE });
		return [];
	});
	if (invitations.length === 0) return outcome();

	const organizationName = (await ports.settings.getOrganizationName(ports.auth.orgId)) ?? 'your unit';
	const delivered = await settleEachAddress(
		invitations,
		results,
		(invitation) =>
			completeInvitation(ports, {
				...invitation,
				actorUserId,
				actorEmail: input.actorEmail ?? null,
				origin: input.origin ?? '',
				organizationName,
				accessCommand
			}),
		ADDRESS_UNFINISHED_MESSAGE
	);
	for (const result of delivered) results.set(result.email, result);

	const emails = addresses.filter((email) => results.get(email)?.status === 'invited');
	if (emails.length > 0) {
		try {
			await ports.notifications.notifyAdmins(ports.auth.orgId, actorUserId, {
				type: 'member_invited',
				title: emails.length === 1 ? 'Member Invited' : 'Members Invited',
				message:
					emails.length === 1
						? `"${input.actorEmail ?? ''}" invited "${emails[0]}" to the unit.`
						: `"${input.actorEmail ?? ''}" invited ${emails.length} people to the unit: ${emails.join(', ')}.`,
				link: `/org/${ports.auth.orgId}/settings/general`
			});
		} catch (error) {
			console.error('[org-settings-member-management]', {
				status: 'invited-notification-failed',
				organizationId: ports.auth.orgId,
				error: sanitizeErrorForLog(error)
			});
		}
	}

	return outcome();
}

const ADDRESS_FAILED_MESSAGE = "This invitation couldn't be created. Try again.";

const ADDRESS_UNFINISHED_MESSAGE =
	"This invitation was created but couldn't be finished. Resend or revoke it from Waiting on them.";

const ADDRESS_CONCURRENCY = 5;

async function settleEachAddress<T extends string | { email: string }, R>(
	items: readonly T[],
	results: Map<string, InviteAddressResult>,
	work: (item: T) => Promise<R>,
	unexpectedMessage = ADDRESS_FAILED_MESSAGE
): Promise<R[]> {
	const settled: R[] = [];
	let next = 0;
	const worker = async () => {
		while (next < items.length) {
			const item = items[next++];
			try {
				settled.push(await work(item));
			} catch (error) {
				const email = typeof item === 'string' ? item : item.email;
				results.set(email, { email, status: 'failed', message: addressFailureMessage(error, unexpectedMessage) });
			}
		}
	};
	await Promise.all(Array.from({ length: Math.min(ADDRESS_CONCURRENCY, items.length) }, worker));
	return settled;
}

function addressFailureMessage(error: unknown, unexpectedMessage: string): string {
	if (error instanceof RequestFailure && (error.status < 500 || error.publicMessage)) return error.message;
	console.error('[org-settings-member-management]', {
		status: 'invitation-address-failed',
		error: sanitizeErrorForLog(error)
	});
	return unexpectedMessage;
}

function inviteOutcome(
	addresses: readonly string[],
	results: ReadonlyMap<string, InviteAddressResult>
): { inviteSuccess: true; inviteResults: InviteAddressResult[]; inviteMessage: string } {
	const inviteResults = addresses.map(
		(email) => results.get(email) ?? { email, status: 'failed' as const, message: ADDRESS_FAILED_MESSAGE }
	);
	const count = (status: InviteAddressResult['status']) => inviteResults.filter((r) => r.status === status).length;
	const inviteMessage =
		inviteResults.length === 1
			? inviteResults[0].message
			: [
					[count('invited'), 'invited'],
					[count('already-invited'), 'already invited'],
					[count('failed'), 'not invited']
				]
					.filter(([n]) => n)
					.map(([n, label]) => `${n} ${label}.`)
					.join(' ');
	return { inviteSuccess: true, inviteResults, inviteMessage };
}

async function completeInvitation(
	ports: InviteOrganizationMemberPorts,
	invitation: {
		email: string;
		invitationId: string;
		createdAt: string;
		account: { id: string } | null;
		rateLimit: Record<string, unknown> | null;
		actorUserId: string;
		actorEmail: string | null;
		origin: string;
		organizationName: string;
		accessCommand: ReturnType<typeof memberAccessCommandToStorage>;
	}
): Promise<InviteAddressResult> {
	const { email, invitationId, account, accessCommand } = invitation;
	try {
		await ports.audit.log({
			action: 'member.invite',
			resourceType: 'organization',
			record: maskEmail(email),
			details: { role: accessCommand.role }
		});
	} catch (error) {
		const withdrawn = await ports.settings.revokeInvitation(ports.auth.orgId, invitationId);
		if (withdrawn.status !== 'revoked') throw error;
		console.error('[org-settings-member-management]', {
			status: 'invitation-audit-failed-withdrawn',
			organizationId: ports.auth.orgId,
			invitationId,
			error: sanitizeErrorForLog(error)
		});
		fail(500, ADDRESS_FAILED_MESSAGE, { publicMessage: true });
	}

	if (!account) {
		const bridge = await bridgeInvitationToAccessRequest(ports, {
			organizationId: ports.auth.orgId,
			invitationId,
			email,
			invitedBy: invitation.actorUserId,
			invitedAt: invitation.createdAt,
			role: accessCommand.role,
			memberPreset: accessCommand.memberPreset,
			capabilityOverrides: accessCommand.capabilityOverrides,
			accessScopeKind: accessCommand.accessScopeKind,
			accessScopeGroupIds: accessCommand.accessScopeGroupIds
		});
		if (bridge.status === 'invitation-not-pending') {
			fail(
				409,
				'The invitation was withdrawn or expired before platform access setup could be linked. Send a new invitation.'
			);
		}
		await issueInvitationAccountSetupLink(ports, {
			accessRequestId: bridge.accessRequestId,
			organizationId: ports.auth.orgId,
			invitationId,
			email,
			invitedBy: invitation.actorUserId,
			publicOrigin: invitation.origin
		});
	}

	if (account) {
		await notifyInvitedAccount(ports, {
			userId: account.id,
			invitationId,
			organizationName: invitation.organizationName
		});
	}

	const deliveryStatus = await deliverInvitationEmail(ports, {
		invitationId,
		email,
		actorEmail: invitation.actorEmail,
		origin: invitation.origin,
		requiresAccountSetup: !account,
		organizationName: invitation.organizationName,
		mode: 'initial',
		rateLimit: invitation.rateLimit
	});

	return {
		email,
		status: 'invited',
		message:
			deliveryStatus === 'failed'
				? 'Invited, but the email failed. Resend it from Waiting on them.'
				: deliveryStatus === 'sent'
					? 'Invited. The email is on its way.'
					: 'Invited. Tell them to sign in to Troop to Task to see it.'
	};
}

async function notifyInvitedAccount(
	ports: OrganizationSettingsMemberManagementPorts,
	input: { userId: string; invitationId: string; organizationName: string }
): Promise<void> {
	try {
		await ports.notifications.notifyUser(null, input.userId, {
			type: 'organization_invitation_received',
			title: `Invitation to join ${input.organizationName}`,
			message: `You've been invited to join ${input.organizationName}. Open your invitations to accept or decline.`,
			link: '/dashboard?show=all'
		});
	} catch (error) {
		console.error('[org-settings-member-management]', {
			status: 'invitation-received-notification-failed',
			organizationId: ports.auth.orgId,
			invitationId: input.invitationId,
			error: sanitizeErrorForLog(error)
		});
	}
}

async function bridgeInvitationToAccessRequest(
	ports: OrganizationSettingsMemberManagementPorts,
	input: OrganizationInvitationAccessRequestBridgeInput
): Promise<
	{ status: 'created' | 'linked' | 'already-linked'; accessRequestId: string } | { status: 'invitation-not-pending' }
> {
	const result = await ports.settings.createOrLinkApprovedAccessRequestForInvitation(input);
	if (result.status === 'invitation-not-pending') {
		await ports.audit.log({
			action: 'member.invite_access_request_link_failed',
			resourceType: 'organization',
			details: { email: input.email, invitationId: input.invitationId, reason: result.status, blocked: false },
			severity: 'warning'
		});
		return { status: 'invitation-not-pending' };
	}
	if (result.status === 'failed') {
		return blockInvitationAndFail(ports, {
			organizationId: input.organizationId,
			invitationId: input.invitationId,
			blockedBy: input.invitedBy,
			email: input.email,
			reason: result.message,
			failureAction: 'member.invite_access_request_link_failed',
			blockFailureAction: 'member.invite_access_request_link_block_failed',
			publicMessages: {
				blocked: 'Invitation could not be created because platform access setup could not be linked',
				failed:
					'Platform access setup could not be linked. Check Waiting on them and revoke the invitation if it is still listed.'
			}
		});
	}

	await ports.audit.log({
		action:
			result.status === 'created'
				? 'member.invite_access_request_created'
				: result.status === 'linked'
					? 'member.invite_access_request_linked'
					: 'member.invite_access_request_already_linked',
		resourceType: 'organization',
		details: {
			email: input.email,
			invitationId: input.invitationId,
			accessRequestId: result.accessRequestId
		},
		severity: 'info'
	});

	return { status: result.status, accessRequestId: result.accessRequestId };
}

async function blockInvitationAndFail(
	ports: OrganizationSettingsMemberManagementPorts,
	input: {
		organizationId: string;
		invitationId: string;
		blockedBy: string;
		email: string;
		reason: string;
		failureAction: string;
		blockFailureAction: string;
		failureDetails?: Record<string, unknown>;
		publicMessages: { blocked: string; failed: string };
	}
): Promise<never> {
	const blockResult = await ports.settings.blockInvitationAfterAccessRequestBridgeFailure({
		organizationId: input.organizationId,
		invitationId: input.invitationId,
		blockedBy: input.blockedBy,
		reason: input.reason
	});

	await ports.audit.log({
		action: input.failureAction,
		resourceType: 'organization',
		details: {
			email: input.email,
			invitationId: input.invitationId,
			...(input.failureDetails ?? { reason: input.reason }),
			blocked: blockResult.status === 'blocked'
		},
		severity: blockResult.status === 'failed' ? 'critical' : 'warning'
	});

	if (blockResult.status === 'failed') {
		await ports.audit.log({
			action: input.blockFailureAction,
			resourceType: 'organization',
			details: {
				email: input.email,
				invitationId: input.invitationId,
				reason: blockResult.message
			},
			severity: 'critical'
		});
	}

	if (blockResult.status === 'not-pending') {
		fail(409, 'This invitation was withdrawn while it was being created.');
	}
	fail(500, input.publicMessages[blockResult.status], { publicMessage: true });
}

async function issueInvitationAccountSetupLink(
	ports: InviteOrganizationMemberPorts,
	input: {
		accessRequestId: string;
		organizationId: string;
		invitationId: string;
		email: string;
		invitedBy: string;
		publicOrigin: string;
	}
): Promise<void> {
	const issuance = createAccountSetupLinkIssuance({
		setupLinks: ports.setupLinks,
		setupDelivery: ports.setupDelivery,
		audit: (event) => ports.audit.log(event)
	});

	let notCreatedReason: AccountSetupLinkNotCreatedReason | 'provider-error' | null = null;
	try {
		const issued = await issuance.issue({
			accessRequestId: input.accessRequestId,
			email: input.email,
			publicOrigin: input.publicOrigin,
			origin: 'organization_invitation',
			context: { invitationId: input.invitationId }
		});
		if (issued.status !== 'not_created') return;
		notCreatedReason = issued.reason;
	} catch (error) {
		console.error('[org-settings-member-management]', {
			operation: 'issueInvitationAccountSetupLink',
			error: redactProviderError(error)
		});
		notCreatedReason = 'provider-error';
	}

	if (notCreatedReason === 'concurrent-create') {
		await ports.audit.log({
			action: 'member.invite_account_setup_link_not_created',
			resourceType: 'organization',
			details: {
				email: input.email,
				invitationId: input.invitationId,
				accessRequestId: input.accessRequestId,
				reason: notCreatedReason
			},
			severity: 'info'
		});
		return;
	}

	await blockInvitationAndFail(ports, {
		organizationId: input.organizationId,
		invitationId: input.invitationId,
		blockedBy: input.invitedBy,
		email: input.email,
		reason: notCreatedReason,
		failureAction: 'member.invite_account_setup_link_not_created',
		blockFailureAction: 'member.invite_account_setup_link_block_failed',
		failureDetails: { accessRequestId: input.accessRequestId, reason: notCreatedReason },
		publicMessages: {
			blocked: 'Invitation could not be created because the account setup link could not be issued',
			failed:
				'The account setup link could not be issued. Check Waiting on them and revoke the invitation if it is still listed.'
		}
	});
}

export async function resendOrganizationInvitation(
	ports: OrganizationSettingsMemberManagementPorts,
	input: ResendOrganizationInvitationInput
): Promise<{
	success: true;
	inviteSuccess: true;
	inviteDeliveryStatus: 'sent' | 'failed' | 'not_configured';
	inviteMessage: string;
}> {
	await requireGovernancePolicy(ports, POLICY_ACTION_CATALOG.organization.inviteMember);

	if (!validateUUID(input.inviteId)) {
		fail(400, 'Invalid invitation ID');
	}

	const invitation = await ports.settings.findPendingInvitationById(ports.auth.orgId, input.inviteId);
	if (!invitation) {
		fail(404, 'Pending invitation not found');
	}
	if (invitation.status === 'expired') {
		fail(400, 'Invitation has expired. Create a new invitation instead.');
	}

	const rateLimit = await checkInvitationRateLimit(ports, {
		action: 'resend',
		actorUserId: requireActorUserId(ports.auth),
		email: invitation.email,
		invitationId: invitation.id
	});
	const existingUserAccount = await ports.settings.findUserAccountByEmail(invitation.email);
	const hasUsableUserAccount = !!existingUserAccount && existingUserAccount.emailConfirmed !== false;
	const requiresAccessRequest = !invitation.requiresAccountSetup && !hasUsableUserAccount;

	const organizationName = (await ports.settings.getOrganizationName(ports.auth.orgId)) ?? 'your unit';
	const deliveryStatus = await deliverInvitationEmail(ports, {
		invitationId: invitation.id,
		email: invitation.email,
		actorEmail: input.actorEmail ?? null,
		origin: input.origin,
		requiresAccountSetup: invitation.requiresAccountSetup,
		requiresAccessRequest,
		organizationName,
		mode: 'resend',
		rateLimit
	});

	return {
		success: true,
		inviteSuccess: true,
		inviteDeliveryStatus: deliveryStatus,
		inviteMessage:
			deliveryStatus === 'failed'
				? 'Invitation email delivery failed. The pending invitation is still intact and can be resent.'
				: deliveryStatus === 'not_configured'
					? 'Invitation email delivery is not configured.'
					: 'Invitation email resent.'
	};
}

async function deliverInvitationEmail(
	ports: OrganizationSettingsMemberManagementPorts,
	input: {
		invitationId: string;
		email: string;
		actorEmail: string | null;
		origin: string;
		requiresAccountSetup: boolean;
		requiresAccessRequest?: boolean;
		organizationName: string;
		mode: 'initial' | 'resend';
		rateLimit?: Record<string, unknown> | null;
	}
): Promise<'sent' | 'failed' | 'not_configured'> {
	if (!ports.invitationDelivery || !input.origin) {
		return 'not_configured';
	}

	let delivery: Awaited<ReturnType<OrganizationInvitationDeliveryPort['sendInvitationEmail']>>;
	try {
		delivery = await ports.invitationDelivery.sendInvitationEmail({
			organizationId: ports.auth.orgId,
			invitationId: input.invitationId,
			email: input.email,
			organizationName: input.organizationName,
			invitedByEmail: input.actorEmail,
			origin: input.origin,
			requiresAccountSetup: input.requiresAccountSetup,
			requiresAccessRequest: input.requiresAccessRequest
		});
	} catch (error) {
		await ports.audit.log({
			action:
				input.mode === 'resend' ? 'member.invite_email_resend_delivery_failed' : 'member.invite_email_delivery_failed',
			resourceType: 'organization',
			details: {
				email: input.email,
				invitationId: input.invitationId,
				deliveryMode: input.mode,
				reason: 'outbox-write-failed',
				...(input.rateLimit ? { rateLimit: input.rateLimit } : {})
			},
			severity: 'warning'
		});
		console.error('[org-settings-member-management]', {
			status: 'invitation-email-delivery-failed',
			organizationId: ports.auth.orgId,
			invitationId: input.invitationId,
			mode: input.mode,
			error: sanitizeErrorForLog(error)
		});
		return 'failed';
	}

	await ports.audit.log({
		action:
			delivery.status !== 'failed'
				? input.mode === 'resend'
					? 'member.invite_email_resent'
					: 'member.invite_email_sent'
				: input.mode === 'resend'
					? 'member.invite_email_resend_delivery_failed'
					: 'member.invite_email_delivery_failed',
		resourceType: 'organization',
		details: {
			email: input.email,
			invitationId: input.invitationId,
			outboxId: delivery.outbox.id,
			...(delivery.status === 'sent_recording_failed' ? { recordingFailed: true } : {}),
			deliveryMode: input.mode,
			...(input.rateLimit ? { rateLimit: input.rateLimit } : {})
		},
		severity: delivery.status === 'sent' ? 'info' : 'warning'
	});

	return delivery.status === 'sent_recording_failed' ? 'sent' : delivery.status;
}

export async function revokeOrganizationInvitation(
	ports: OrganizationSettingsMemberManagementPorts,
	input: RevokeOrganizationInvitationInput
): Promise<{ success: true; inviteSuccess: true; inviteMessage: string }> {
	await requireGovernancePolicy(ports, POLICY_ACTION_CATALOG.organization.revokeInvitation);

	if (!validateUUID(input.inviteId)) {
		fail(400, 'Invalid invitation ID');
	}

	const revoked = await ports.settings.revokeInvitation(ports.auth.orgId, input.inviteId);
	if (revoked.status === 'not_found') {
		fail(404, 'Invitation not found');
	}
	if (revoked.status === 'expired') {
		await notifyAdminsOfExpiredInvitation(ports, {
			actorUserId: requireActorUserId(ports.auth),
			email: revoked.email
		});
		fail(400, 'Invitation has expired');
	}
	if (revoked.status === 'already_accepted') {
		fail(400, 'Invitation has already been accepted');
	}
	if (revoked.status === 'already_declined') {
		fail(400, 'Invitation has already been declined');
	}
	if (revoked.status !== 'revoked') {
		fail(500, 'Failed to revoke invitation');
	}

	await ports.audit.log({
		action: 'member.invite_revoked',
		resourceType: 'organization',
		resourceId: input.inviteId,
		record: revoked.email ? maskEmail(revoked.email) : 'an invitation',
		details: {}
	});

	await notifyAdminsOfRevokedInvitation(ports, {
		actorUserId: requireActorUserId(ports.auth),
		email: revoked.email
	});

	return { success: true, inviteSuccess: true, inviteMessage: 'Invitation revoked.' };
}

async function checkInvitationRateLimit(
	ports: OrganizationSettingsMemberManagementPorts,
	input: {
		action: OrganizationInvitationRateLimitAction;
		actorUserId: string;
		email: string;
		invitationId?: string | null;
	}
): Promise<Record<string, unknown> | null> {
	if (!ports.invitationRateLimiter) {
		return null;
	}

	const decision = await ports.invitationRateLimiter.check({
		action: input.action,
		actorUserId: input.actorUserId,
		organizationId: ports.auth.orgId,
		recipientEmail: input.email,
		invitationId: input.invitationId
	});
	const details = organizationInvitationRateLimitAuditDetails(decision);
	if (!decision.limited) {
		return details;
	}

	await ports.audit.log({
		action: input.action === 'create' ? 'member.invite_rate_limited' : 'member.invite_resend_rate_limited',
		resourceType: 'organization',
		details: {
			email: input.email,
			...(input.invitationId ? { invitationId: input.invitationId } : {}),
			rateLimit: details
		},
		severity: 'warning'
	});
	fail(429, organizationInvitationRateLimitMessage(input.action, decision.retryAfterMs));
}

async function notifyAdminsOfRevokedInvitation(
	ports: OrganizationSettingsMemberManagementPorts,
	input: { actorUserId: string; email: string | null }
): Promise<void> {
	try {
		await ports.notifications.notifyAdmins(ports.auth.orgId, input.actorUserId, {
			type: 'member_invite_revoked',
			title: 'Invitation Revoked',
			message: input.email
				? `"${input.email}" can no longer use the revoked unit invitation.`
				: 'A unit invitation was revoked.',
			link: `/org/${ports.auth.orgId}/settings/general`
		});
	} catch (error) {
		console.error('[org-settings-member-management]', {
			status: 'revoked-notification-failed',
			organizationId: ports.auth.orgId,
			userId: input.actorUserId,
			error: sanitizeErrorForLog(error)
		});
	}
}

async function notifyAdminsOfExpiredInvitation(
	ports: OrganizationSettingsMemberManagementPorts,
	input: { actorUserId: string; email: string | null }
): Promise<void> {
	try {
		await ports.notifications.notifyAdmins(ports.auth.orgId, input.actorUserId, {
			type: 'member_invite_expired',
			title: 'Invitation Expired',
			message: `"${input.email ?? 'An invitee'}" can no longer use the expired unit invitation.`,
			link: `/org/${ports.auth.orgId}/settings/general`
		});
	} catch (error) {
		console.error('[org-settings-member-management]', {
			status: 'expired-notification-failed',
			organizationId: ports.auth.orgId,
			userId: input.actorUserId,
			error: sanitizeErrorForLog(error)
		});
	}
}
