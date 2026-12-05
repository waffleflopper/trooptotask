import { describe, expect, it } from 'vitest';
import { createTestNotificationPort } from '$lib/server/adapters/inMemory.test-support';
import {
	acceptDashboardInvitation,
	declineDashboardInvitation,
	type DashboardInvitationAcceptResult,
	type DashboardInvitationAuditPort,
	type DashboardInvitationDeclineResult,
	type DashboardOrgAccessPort,
	type DashboardOrganizationSummary,
	type DashboardPendingInvitationSummary
} from './dashboardAccess.server';

function createDashboardOrgAccessPort(
	options: {
		organizations?: DashboardOrganizationSummary[];
		pendingInvitations?: DashboardPendingInvitationSummary[];
		acceptResult?: DashboardInvitationAcceptResult;
		declineResult?: DashboardInvitationDeclineResult;
	} = {}
): DashboardOrgAccessPort & {
	declinedInvitations: Array<{ invitationId: string; userId: string; email: string }>;
	requestedInvitationEmails: string[];
	acceptedInvitations: Array<{ invitationId: string; userId: string; email: string }>;
} {
	const declinedInvitations: Array<{ invitationId: string; userId: string; email: string }> = [];
	const requestedInvitationEmails: string[] = [];
	const acceptedInvitations: Array<{ invitationId: string; userId: string; email: string }> = [];

	return {
		declinedInvitations,
		requestedInvitationEmails,
		acceptedInvitations,
		async listOrganizationsForUser() {
			return options.organizations ?? [];
		},
		async listPendingInvitationsForEmail(email) {
			requestedInvitationEmails.push(email);
			return options.pendingInvitations ?? [];
		},
		async acceptInvitation(input) {
			acceptedInvitations.push(input);
			return options.acceptResult ?? { status: 'accepted', organizationId: 'org-1' };
		},
		async declineInvitation(input) {
			declinedInvitations.push(input);
			return options.declineResult ?? { status: 'declined', organizationId: 'org-1' };
		}
	};
}

function createRecordingAuditFactory(): {
	auditFor: (organizationId: string) => DashboardInvitationAuditPort;
	events: Array<{ organizationId: string; event: Parameters<DashboardInvitationAuditPort['log']>[0] }>;
} {
	const events: Array<{ organizationId: string; event: Parameters<DashboardInvitationAuditPort['log']>[0] }> = [];

	return {
		events,
		auditFor: (organizationId) => ({
			async log(event) {
				events.push({ organizationId, event });
			}
		})
	};
}

describe('acceptDashboardInvitation', () => {
	it('fails when the invitation cannot be found for the current user email', async () => {
		const port = createDashboardOrgAccessPort({
			acceptResult: { status: 'not_found', organizationId: null }
		});

		await expect(
			acceptDashboardInvitation(
				{ dashboard: port, notifications: createTestNotificationPort() },
				{ invitationId: 'missing', userId: 'user-1', email: 'user@example.com' }
			)
		).rejects.toMatchObject({
			status: 404,
			message: 'This invitation is no longer available. Ask the unit to send a new one.'
		});
		expect(port.acceptedInvitations).toEqual([
			{ invitationId: 'missing', userId: 'user-1', email: 'user@example.com' }
		]);
	});

	it('requires completed account setup before accepting an invitation linked from an Access Request', async () => {
		const port = createDashboardOrgAccessPort({
			acceptResult: { status: 'setup_required', organizationId: null }
		});

		await expect(
			acceptDashboardInvitation(
				{ dashboard: port, notifications: createTestNotificationPort() },
				{ invitationId: 'invite-1', userId: 'user-1', email: 'user@example.com' }
			)
		).rejects.toMatchObject({
			status: 403,
			message: 'Complete account setup before accepting this organization invitation'
		});
	});

	it('returns a clear blocked failure when platform access rejection blocks acceptance', async () => {
		const port = createDashboardOrgAccessPort({
			acceptResult: { status: 'blocked', organizationId: 'org-1' }
		});

		await expect(
			acceptDashboardInvitation(
				{ dashboard: port, notifications: createTestNotificationPort() },
				{ invitationId: 'invite-1', userId: 'user-1', email: 'user@example.com' }
			)
		).rejects.toMatchObject({
			status: 400,
			message: 'This organization invitation is no longer available because platform access was rejected'
		});
	});

	it('returns a clear unavailable failure when a suspension holds the invitation', async () => {
		const port = createDashboardOrgAccessPort({
			acceptResult: { status: 'unavailable', organizationId: null }
		});

		await expect(
			acceptDashboardInvitation(
				{ dashboard: port, notifications: createTestNotificationPort() },
				{ invitationId: 'invite-1', userId: 'user-1', email: 'user@example.com' }
			)
		).rejects.toMatchObject({
			status: 409,
			message: 'This Organization invitation is unavailable. Ask the inviting Organization for help.'
		});
	});

	it('accepts through the atomic transition and notifies admins', async () => {
		const port = createDashboardOrgAccessPort({
			acceptResult: { status: 'accepted', organizationId: 'org-1' }
		});
		const notifications = createTestNotificationPort();
		const audit = createRecordingAuditFactory();

		const result = await acceptDashboardInvitation(
			{ dashboard: port, notifications, audit: audit.auditFor },
			{ invitationId: 'invite-1', userId: 'user-1', email: ' USER@EXAMPLE.COM ' }
		);

		expect(result).toEqual({ success: true, accepted: true });
		expect(port.acceptedInvitations).toEqual([
			{ invitationId: 'invite-1', userId: 'user-1', email: 'user@example.com' }
		]);
		expect(notifications.notifications).toEqual([
			{
				target: 'admins',
				orgId: 'org-1',
				excludeUserId: 'user-1',
				notification: {
					type: 'member_joined',
					title: 'New Member Joined',
					message: '"user@example.com" has joined the organization.',
					link: '/org/org-1/settings/general'
				}
			}
		]);
		expect(audit.events).toEqual([
			{
				organizationId: 'org-1',
				event: {
					action: 'organization_invitation.accepted',
					resourceType: 'organization_invitation',
					resourceId: 'invite-1',
					details: {}
				}
			}
		]);
		const auditPayload = JSON.stringify(audit.events);
		expect(auditPayload).not.toContain('USER@EXAMPLE.COM');
		expect(auditPayload).not.toContain('user@example.com');
		expect(auditPayload).not.toContain('/auth/setup-account?token=');
		expect(auditPayload).not.toContain('password');
		expect(auditPayload).not.toContain('service_role');
	});
});

describe('declineDashboardInvitation', () => {
	it('marks the invitation declined for the authenticated invitee and notifies admins', async () => {
		const port = createDashboardOrgAccessPort();
		const notifications = createTestNotificationPort();
		const audit = createRecordingAuditFactory();

		const result = await declineDashboardInvitation(
			{ dashboard: port, notifications, audit: audit.auditFor },
			{
				invitationId: 'invite-1',
				userId: 'user-1',
				email: ' USER@EXAMPLE.COM '
			}
		);

		expect(result).toEqual({ success: true, declined: true });
		expect(port.declinedInvitations).toEqual([
			{ invitationId: 'invite-1', userId: 'user-1', email: 'user@example.com' }
		]);
		expect(notifications.notifications).toEqual([
			{
				target: 'admins',
				orgId: 'org-1',
				excludeUserId: 'user-1',
				notification: {
					type: 'member_invite_declined',
					title: 'Invitation Declined',
					message: '"user@example.com" declined their organization invitation.',
					link: '/org/org-1/settings/general'
				}
			}
		]);
		expect(audit.events).toEqual([
			{
				organizationId: 'org-1',
				event: {
					action: 'organization_invitation.declined',
					resourceType: 'organization_invitation',
					resourceId: 'invite-1',
					details: {
						organizationId: 'org-1',
						userId: 'user-1',
						stateTransition: 'pending.declined'
					}
				}
			}
		]);
		const auditPayload = JSON.stringify(audit.events);
		expect(auditPayload).not.toContain('USER@EXAMPLE.COM');
		expect(auditPayload).not.toContain('user@example.com');
		expect(auditPayload).not.toContain('/auth/setup-account?token=');
		expect(auditPayload).not.toContain('password');
		expect(auditPayload).not.toContain('service_role');
	});

	it('fails when the decline transition cannot find an invitation for the current email', async () => {
		const port = createDashboardOrgAccessPort({ declineResult: { status: 'not_found', organizationId: null } });

		await expect(
			declineDashboardInvitation(
				{ dashboard: port, notifications: createTestNotificationPort() },
				{
					invitationId: 'invite-1',
					userId: 'user-1',
					email: 'user@example.com'
				}
			)
		).rejects.toMatchObject({
			status: 404,
			message: 'This invitation is no longer available. Ask the unit to send a new one.'
		});
	});
});

describe('dashboard invitation denial effects', () => {
	it.each([
		['accept', 'already_accepted', 400],
		['accept', 'already_member', 400],
		['accept', 'not_found', 404],
		['accept', 'blocked', 400],
		['accept', 'unavailable', 409],
		['accept', 'setup_required', 403],
		['accept', 'failed', 500],
		['decline', 'already_accepted', 400],
		['decline', 'already_declined', 400],
		['decline', 'revoked', 400],
		['decline', 'not_found', 404],
		['decline', 'blocked', 400],
		['decline', 'failed', 500]
	] as const)('%s %s does not announce or audit a successful transition', async (action, status, httpStatus) => {
		const port = createDashboardOrgAccessPort(
			action === 'accept'
				? { acceptResult: { status: status as DashboardInvitationAcceptResult['status'], organizationId: 'org-a' } }
				: { declineResult: { status: status as DashboardInvitationDeclineResult['status'], organizationId: 'org-a' } }
		);
		const notifications = createTestNotificationPort();
		const audit = createRecordingAuditFactory();
		await expect(
			(action === 'accept' ? acceptDashboardInvitation : declineDashboardInvitation)(
				{ dashboard: port, notifications, audit: audit.auditFor },
				{ invitationId: 'invite-a', userId: 'invitee', email: ' INVITEE@EXAMPLE.COM ' }
			)
		).rejects.toMatchObject({ status: httpStatus });
		expect(notifications.notifications).toEqual([]);
		expect(audit.events).toEqual([]);
	});
});
