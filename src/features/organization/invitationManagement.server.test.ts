import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestContext } from '$lib/server/adapters/testContext.test-support';
import { createTestSensitiveActionAuthorizer } from '$features/identity/inMemorySensitiveActionAuthorizer.test-support.server';
import {
	createFakeOrganizationInvitationDeliveryPort as createInvitationDeliveryPort,
	createFakeOrganizationInvitationRateLimiter as createInvitationRateLimiter,
	memberAccessFixture as memberAccess
} from './authWorkflowFixtures.test-support';
import { resendOrganizationInvitation, revokeOrganizationInvitation } from './invitationManagement.server';
import {
	createAccountSetupIssuancePorts,
	createOrganizationSettingsMemberManagementPort,
	inviteOrganizationMembers,
	ORGANIZATION_GROUP_ID,
	FOREIGN_GROUP_ID,
	INVITE_ORIGIN
} from './memberManagement.test-support';

beforeEach(() => {
	vi.stubEnv('APP_PUBLIC_ORIGIN', 'https://trooptotask.test');
});

describe('inviteOrganizationMembers', () => {
	it('rejects Group scopes naming groups outside the organization before creating invitations', async () => {
		const ctx = createTestContext({ auth: { userId: 'actor-1', orgId: 'org-1', role: 'admin' } });
		const port = createOrganizationSettingsMemberManagementPort({ organizationGroupIds: [ORGANIZATION_GROUP_ID] });

		await expect(
			inviteOrganizationMembers(
				{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port },
				{
					emails: 'new.user@example.com',
					membershipRole: 'member',
					memberAccess: memberAccess({
						scopeSet: { kind: 'groups', groupIds: [ORGANIZATION_GROUP_ID, FOREIGN_GROUP_ID] }
					}),
					actorEmail: 'actor@example.com'
				}
			)
		).rejects.toMatchObject({ status: 400, message: expect.any(String) });

		expect(port.createdInvitations).toEqual([]);
	});

	it('denies high-access members who are not admin or owner before creating invitations', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'actor-1',
				orgId: 'org-1',
				role: 'member'
			}
		});
		const port = createOrganizationSettingsMemberManagementPort();

		await expect(
			inviteOrganizationMembers(
				{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port },
				{
					emails: 'new.user@example.com',
					membershipRole: 'member',
					memberAccess: memberAccess(),
					actorEmail: 'actor@example.com'
				}
			)
		).rejects.toMatchObject({
			status: 403,
			message: expect.any(String)
		});

		expect(port.invitationLookups).toEqual([]);
		expect(port.createdInvitations).toEqual([]);
		expect(ctx.auditPort.events).toEqual([
			{
				action: 'policy.denied',
				resourceType: 'organization',
				details: {
					policyAction: 'organization.inviteMember',
					reasonCode: 'denied:governance-role'
				},
				severity: 'warning'
			}
		]);
	});

	it('refuses an admin invitation from a member before any lookup', async () => {
		const ctx = createTestContext({ auth: { userId: 'member-1', orgId: 'org-1', role: 'member' } });
		const port = createOrganizationSettingsMemberManagementPort();

		await expect(
			inviteOrganizationMembers(
				{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port },
				{ emails: 'first.admin@example.com, second.admin@example.com', membershipRole: 'admin' }
			)
		).rejects.toMatchObject({ status: 403 });

		expect(port.invitationLookups).toEqual([]);
		expect(port.createdInvitations).toEqual([]);
	});

	it('requires owner rights before creating admin invitations', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'actor-1',
				orgId: 'org-1',
				role: 'admin'
			}
		});
		const port = createOrganizationSettingsMemberManagementPort();

		await expect(
			inviteOrganizationMembers(
				{
					auth: ctx.auth,
					audit: ctx.audit,
					notifications: ctx.notifications,
					settings: port
				},
				{
					emails: 'new.admin@example.com',
					membershipRole: 'admin',
					actorEmail: 'actor@example.com'
				}
			)
		).rejects.toMatchObject({
			status: 403,
			message: expect.any(String)
		});

		expect(port.invitationLookups).toEqual([]);
		expect(port.createdInvitations).toEqual([]);
		expect(ctx.auditPort.events).toEqual([
			{
				action: 'policy.denied',
				resourceType: 'organization',
				details: {
					policyAction: 'organization.updateAdminAccess',
					reasonCode: 'denied:owner-only'
				},
				severity: 'warning'
			}
		]);
	});

	it('requires recent assurance before creating high-privilege invitations', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'owner-1',
				orgId: 'org-1',
				role: 'owner'
			},
			sensitiveActionDecision: {
				allowed: false,
				reason: 'denied.staleSession',
				requiresStepUp: true,
				sessionAgeMs: 60 * 60 * 1000
			}
		});
		const port = createOrganizationSettingsMemberManagementPort();
		const delivery = createInvitationDeliveryPort('sent');

		await expect(
			inviteOrganizationMembers(
				{
					auth: ctx.auth,
					audit: ctx.audit,
					notifications: ctx.notifications,
					settings: port,
					invitationDelivery: delivery,
					sensitiveActionAuthorizer: ctx.sensitiveActionAuthorizer
				},
				{
					emails: 'new.admin@example.com',
					membershipRole: 'admin',
					actorEmail: 'owner@example.com',
					origin: 'https://trooptotask.test'
				}
			)
		).rejects.toMatchObject({
			status: 403,
			message: expect.any(String),
			requiresStepUp: true,
			stepUpPath: '/auth/login'
		});

		expect(port.createdInvitations).toEqual([]);
		expect(delivery.deliveries).toEqual([]);
		expect(ctx.auditPort.events).toEqual([
			{
				action: 'member.high_privilege_invite_authorization_denied',
				resourceType: 'organization',
				resourceId: 'org-1',
				details: {
					emails: ['new.admin@example.com'],
					membershipRole: 'admin',
					memberPreset: 'editor',
					sensitiveAction: expect.objectContaining({
						action: 'organization.member.inviteHighPrivilege',
						target: { type: 'organization', id: 'org-1' },
						reason: 'denied.staleSession',
						requiresStepUp: true
					})
				},
				severity: 'warning'
			}
		]);
	});

	it('reports an invalid address without querying pending invites when no address is valid', async () => {
		const ctx = createTestContext();
		const port = createOrganizationSettingsMemberManagementPort();

		const result = await inviteOrganizationMembers(
			{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port },
			{
				emails: 'not-an-email',
				membershipRole: 'member',
				memberAccess: memberAccess(),
				actorEmail: 'actor@example.com'
			}
		);

		expect(result.inviteResults).toMatchObject([{ email: 'not-an-email', status: 'failed' }]);
		expect(port.invitationLookups).toEqual([]);
	});

	it('rejects a submission with no address or more than fifty', async () => {
		const ctx = createTestContext();
		const port = createOrganizationSettingsMemberManagementPort();
		const ports = { auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port };
		const input = { membershipRole: 'member' as const, memberAccess: memberAccess(), actorEmail: 'actor@example.com' };

		await expect(inviteOrganizationMembers(ports, { ...input, emails: ' ,\n ' })).rejects.toMatchObject({
			status: 400
		});
		const fiftyOne = Array.from({ length: 51 }, (_, index) => `person${index}@example.com`).join('\n');
		await expect(inviteOrganizationMembers(ports, { ...input, emails: fiftyOne })).rejects.toMatchObject({
			status: 400
		});
		expect(port.createdInvitations).toEqual([]);
	});

	it('invites each new address in one write and reports invalid, already-invited and refused addresses without blocking the rest', async () => {
		const ctx = createTestContext({ auth: { userId: 'actor-1', orgId: 'org-1' } });
		const port = createOrganizationSettingsMemberManagementPort({ pendingEmails: ['taken@example.com'] });
		const delivery = createInvitationDeliveryPort('sent');
		const rateLimiter = {
			async check(input: { recipientEmail: string }) {
				const limited = input.recipientEmail === 'busy@example.com';
				return {
					limited,
					retryAfterMs: limited ? 60_000 : undefined,
					action: 'create' as const,
					checks: []
				};
			}
		};

		const result = await inviteOrganizationMembers(
			{
				auth: ctx.auth,
				audit: ctx.audit,
				notifications: ctx.notifications,
				settings: port,
				invitationDelivery: delivery,
				invitationRateLimiter: rateLimiter
			},
			{
				emails: 'One@Example.com, not-an-email\ntaken@example.com; busy@example.com\n\ntwo@example.com one@example.com',
				membershipRole: 'member',
				memberAccess: memberAccess({ memberPreset: 'viewer' }),
				actorEmail: 'actor@example.com'
			}
		);

		expect(result.inviteResults.map(({ email, status }) => ({ email, status }))).toEqual([
			{ email: 'one@example.com', status: 'invited' },
			{ email: 'not-an-email', status: 'failed' },
			{ email: 'taken@example.com', status: 'already-invited' },
			{ email: 'busy@example.com', status: 'failed' },
			{ email: 'two@example.com', status: 'invited' }
		]);
		expect(port.invitationLookups).toEqual([
			{
				orgId: 'org-1',
				emails: ['one@example.com', 'taken@example.com', 'busy@example.com', 'two@example.com']
			}
		]);
		expect(port.createInvitationCalls).toEqual([2]);
		expect(port.createdInvitations.map((invitation) => invitation.email).sort()).toEqual([
			'one@example.com',
			'two@example.com'
		]);
		expect(
			ctx.auditPort.events.filter((event) => event.action === 'member.invite').map((event) => event.record)
		).toEqual(expect.arrayContaining(['o***@example.com', 't***@example.com']));
		expect(ctx.auditPort.events.filter((event) => event.action === 'member.invite')).toHaveLength(2);
		expect(ctx.auditPort.events.filter((event) => event.action === 'member.invite_email_sent')).toHaveLength(2);
		expect(delivery.deliveries).toHaveLength(2);
		const notices = ctx.notificationPort.notifications.filter((entry) => entry.target === 'admins');
		expect(notices.map((entry) => entry.notification.type)).toEqual(['member_invited']);
		expect(notices[0].notification.message).toContain('one@example.com, two@example.com');
		expect(notices[0].notification.message).not.toContain('busy@example.com');
	});

	it('lets an owner with recent assurance invite several admins after one step-up check', async () => {
		const ctx = createTestContext({ auth: { userId: 'owner-1', orgId: 'org-1', role: 'owner' } });
		const authorizer = createTestSensitiveActionAuthorizer();
		const port = createOrganizationSettingsMemberManagementPort();

		const result = await inviteOrganizationMembers(
			{
				auth: ctx.auth,
				audit: ctx.audit,
				notifications: ctx.notifications,
				settings: port,
				sensitiveActionAuthorizer: authorizer
			},
			{
				emails: 'first.admin@example.com\nsecond.admin@example.com',
				membershipRole: 'admin',
				actorEmail: 'owner@example.com'
			}
		);

		expect(result.inviteResults.map(({ email, status }) => ({ email, status }))).toEqual([
			{ email: 'first.admin@example.com', status: 'invited' },
			{ email: 'second.admin@example.com', status: 'invited' }
		]);
		expect(authorizer.requests).toEqual([
			{
				action: 'organization.member.inviteHighPrivilege',
				actorUserId: 'owner-1',
				target: { type: 'organization', id: 'org-1' }
			}
		]);
		expect(port.createdInvitations.map(({ email, role }) => ({ email, role }))).toEqual([
			{ email: 'first.admin@example.com', role: 'admin' },
			{ email: 'second.admin@example.com', role: 'admin' }
		]);
	});

	it('rejects member invitations without a submitted Member Preset before creating an invitation', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'actor-1',
				orgId: 'org-1'
			}
		});
		const port = createOrganizationSettingsMemberManagementPort();

		await expect(
			inviteOrganizationMembers(
				{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port },
				{
					emails: 'new.user@example.com',
					membershipRole: 'member',
					actorEmail: 'actor@example.com'
				}
			)
		).rejects.toMatchObject({
			status: 400,
			message: 'Member preset is required'
		});

		expect(port.createdInvitations).toEqual([]);
	});

	it('allows admins to create ordinary member invitations without member-management authority', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'admin-1',
				orgId: 'org-1',
				role: 'admin'
			}
		});
		const port = createOrganizationSettingsMemberManagementPort();

		await inviteOrganizationMembers(
			{
				auth: ctx.auth,
				audit: ctx.audit,
				notifications: ctx.notifications,
				settings: port,
				sensitiveActionAuthorizer: ctx.sensitiveActionAuthorizer
			},
			{
				emails: 'member@example.com',
				membershipRole: 'member',
				memberAccess: memberAccess({ memberPreset: 'viewer' }),
				actorEmail: 'admin@example.com'
			}
		);

		expect(port.createdInvitations).toHaveLength(1);
		expect(port.createdInvitations[0]).toMatchObject({
			role: 'member',
			memberPreset: 'viewer'
		});
		expect(ctx.sensitiveActionAuthorizer.requests).toEqual([]);
	});

	it('creates the invitation with target member access, logs the audit event, and notifies admins', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'actor-1',
				orgId: 'org-1'
			}
		});
		const port = createOrganizationSettingsMemberManagementPort();

		const result = await inviteOrganizationMembers(
			{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port },
			{
				emails: 'NEW.USER@EXAMPLE.COM',
				membershipRole: 'member',
				memberAccess: memberAccess({
					memberPreset: 'operator',
					capabilityOverrides: { calendar: 'configure' },
					scopeSet: { kind: 'groups', groupIds: ['11111111-1111-4111-8111-111111111111'] }
				}),
				actorEmail: 'actor@example.com'
			}
		);

		expect(result.inviteResults).toMatchObject([{ email: 'new.user@example.com', status: 'invited' }]);
		expect(port.createdInvitations).toEqual([
			{
				organizationId: 'org-1',
				email: 'new.user@example.com',
				invitedBy: 'actor-1',
				role: 'member',
				memberPreset: 'operator',
				capabilityOverrides: { calendar: 'configure' },
				accessScopeKind: 'groups',
				accessScopeGroupIds: ['11111111-1111-4111-8111-111111111111']
			}
		]);
		expect(ctx.auditPort.events).toEqual([
			{
				action: 'member.invite',
				resourceType: 'organization',
				record: 'n***@example.com',
				details: { role: 'member' }
			}
		]);
		expect(ctx.notificationPort.notifications).toEqual([
			{
				target: 'user',
				orgId: null,
				userId: 'user-1',
				notification: {
					type: 'organization_invitation_received',
					title: expect.any(String),
					message: expect.any(String),
					link: '/dashboard?show=all'
				}
			},
			{
				target: 'admins',
				orgId: 'org-1',
				excludeUserId: 'actor-1',
				notification: {
					type: 'member_invited',
					title: 'Member Invited',
					message: expect.any(String),
					link: '/org/org-1/settings/general'
				}
			}
		]);
	});

	it('tells the admin an invitation exists only when its audit write fails and it cannot be withdrawn', async () => {
		const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
		const invite = async (
			port: ReturnType<typeof createOrganizationSettingsMemberManagementPort>,
			auditFails: boolean
		) => {
			const ctx = createTestContext({ auth: { userId: 'actor-1', orgId: 'org-1' } });
			if (auditFails) vi.spyOn(ctx.audit, 'log').mockRejectedValue(new Error('audit store unavailable'));
			const result = await inviteOrganizationMembers(
				{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port },
				{
					emails: 'invitee@example.com',
					membershipRole: 'member',
					memberAccess: memberAccess(),
					actorEmail: 'actor@example.com'
				}
			);
			return result.inviteResults[0];
		};

		const unfinishedPort = createOrganizationSettingsMemberManagementPort({
			revokeInvitationResult: { status: 'failed', email: null }
		});
		const unfinished = await invite(unfinishedPort, true);
		const withdrawn = await invite(createOrganizationSettingsMemberManagementPort(), true);
		const neverCreated = await invite(
			createOrganizationSettingsMemberManagementPort({ createInvitationError: 'insert failed' }),
			false
		);

		expect(unfinishedPort.createdInvitations).toHaveLength(1);
		expect(unfinished).toMatchObject({ email: 'invitee@example.com', status: 'failed' });
		expect(withdrawn).toMatchObject({ email: 'invitee@example.com', status: 'failed' });
		expect(neverCreated).toMatchObject({ email: 'invitee@example.com', status: 'failed' });
		expect(unfinished.message).not.toBe(neverCreated.message);
		expect(withdrawn.message).toBe(neverCreated.message);
		consoleErrorSpy.mockRestore();
	});

	it.each([
		{ invitee: 'without an account', existingUserAccount: null },
		{ invitee: 'with an account', existingUserAccount: undefined }
	])(
		'withdraws an invitation $invitee whose audit write fails before anything reaches them, and the others still go out',
		async ({ existingUserAccount }) => {
			const ctx = createTestContext({ auth: { userId: 'actor-1', orgId: 'org-1' } });
			const port = createOrganizationSettingsMemberManagementPort({ existingUserAccount });
			const issuance = createAccountSetupIssuancePorts();
			const delivery = createInvitationDeliveryPort('sent');
			const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
			let auditDown = true;
			const log = ctx.audit.log.bind(ctx.audit);
			vi.spyOn(ctx.audit, 'log').mockImplementation(async (event) => {
				if (auditDown && event.action === 'member.invite' && event.record === 's***@example.com') {
					throw new Error('audit store unavailable');
				}
				return log(event);
			});
			const send = (emails: string) =>
				inviteOrganizationMembers(
					{
						auth: ctx.auth,
						audit: ctx.audit,
						notifications: ctx.notifications,
						settings: port,
						setupLinks: issuance.setupLinks,
						setupDelivery: issuance.setupDelivery,
						invitationDelivery: delivery,
						invitationRateLimiter: createInvitationRateLimiter({ limited: false, action: 'create' })
					},
					{ emails, membershipRole: 'member', memberAccess: memberAccess(), actorEmail: 'actor@example.com' }
				);

			const first = await send('stuck@example.com, fine@example.com');

			expect(first.inviteResults).toEqual([
				expect.objectContaining({ email: 'stuck@example.com', status: 'failed' }),
				expect.objectContaining({ email: 'fine@example.com', status: 'invited' })
			]);
			expect(port.invitationStatuses.get('invite-created')).toEqual({ email: 'stuck@example.com', status: 'revoked' });
			expect(port.accessRequestBridges.map((bridge) => bridge.email)).toEqual(
				existingUserAccount === null ? ['fine@example.com'] : []
			);
			expect(issuance.setupLinkRequests).toHaveLength(existingUserAccount === null ? 1 : 0);
			expect(issuance.setupDeliveries.map((setup) => setup.email)).toEqual(
				existingUserAccount === null ? ['fine@example.com'] : []
			);
			expect(
				ctx.notificationPort.notifications
					.filter((entry) => entry.target === 'user')
					.map((entry) => entry.notification.type)
			).toEqual(existingUserAccount === null ? [] : ['organization_invitation_received']);
			expect(delivery.deliveries).toEqual([expect.objectContaining({ email: 'fine@example.com' })]);
			expect(ctx.auditPort.events.map((event) => event.action)).not.toContain('member.invite_revoked');

			auditDown = false;
			const second = await send('stuck@example.com');

			expect(second.inviteResults).toEqual([
				expect.objectContaining({ email: 'stuck@example.com', status: 'invited' })
			]);
			expect(delivery.deliveries).toEqual([
				expect.objectContaining({ email: 'fine@example.com' }),
				expect.objectContaining({ email: 'stuck@example.com' })
			]);
			consoleErrorSpy.mockRestore();
		}
	);

	it('creates a pending Access Request bridge for a non-user invitation without granting membership', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'actor-1',
				orgId: 'org-1'
			}
		});
		const port = createOrganizationSettingsMemberManagementPort({ existingUserAccount: null });

		await inviteOrganizationMembers(
			{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port },
			{
				emails: 'NEW.USER@EXAMPLE.COM',
				membershipRole: 'member',
				memberAccess: memberAccess({
					memberPreset: 'operator',
					capabilityOverrides: { calendar: 'configure' },
					scopeSet: { kind: 'groups', groupIds: ['11111111-1111-4111-8111-111111111111'] }
				}),
				actorEmail: 'actor@example.com'
			}
		);

		expect(port.userAccountLookups).toEqual(['new.user@example.com']);
		expect(port.accessRequestBridges).toEqual([
			{
				organizationId: 'org-1',
				invitationId: 'invite-created',
				email: 'new.user@example.com',
				invitedBy: 'actor-1',
				invitedAt: '2026-05-22T12:00:00.000Z',
				role: 'member',
				memberPreset: 'operator',
				capabilityOverrides: { calendar: 'configure' },
				accessScopeKind: 'groups',
				accessScopeGroupIds: ['11111111-1111-4111-8111-111111111111']
			}
		]);
		expect(ctx.auditPort.events).toContainEqual({
			action: 'member.invite_access_request_created',
			resourceType: 'organization',
			details: {
				email: 'new.user@example.com',
				invitationId: 'invite-created',
				accessRequestId: 'access-request-1'
			},
			severity: 'info'
		});
		expect(ctx.notificationPort.notifications).toHaveLength(1);
	});

	it('links an existing pending Access Request for a non-user duplicate request instead of creating another request', async () => {
		const ctx = createTestContext();
		const port = createOrganizationSettingsMemberManagementPort({
			existingUserAccount: null,
			accessRequestBridgeResult: { status: 'linked', accessRequestId: 'pending-request-1' }
		});

		await inviteOrganizationMembers(
			{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port },
			{
				emails: 'pending@example.com',
				membershipRole: 'member',
				memberAccess: memberAccess({ memberPreset: 'viewer' }),
				actorEmail: 'actor@example.com'
			}
		);

		expect(port.accessRequestBridges).toHaveLength(1);
		expect(ctx.auditPort.events).toContainEqual({
			action: 'member.invite_access_request_linked',
			resourceType: 'organization',
			details: {
				email: 'pending@example.com',
				invitationId: 'invite-created',
				accessRequestId: 'pending-request-1'
			},
			severity: 'info'
		});
	});

	it('records idempotent Access Request invitation links without treating them as duplicate invitation rows', async () => {
		const ctx = createTestContext();
		const port = createOrganizationSettingsMemberManagementPort({
			existingUserAccount: null,
			accessRequestBridgeResult: { status: 'already-linked', accessRequestId: 'pending-request-1' }
		});

		await inviteOrganizationMembers(
			{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port },
			{
				emails: 'pending@example.com',
				membershipRole: 'member',
				memberAccess: memberAccess({ memberPreset: 'viewer' }),
				actorEmail: 'actor@example.com'
			}
		);

		expect(port.createdInvitations).toHaveLength(1);
		expect(ctx.auditPort.events).toContainEqual({
			action: 'member.invite_access_request_already_linked',
			resourceType: 'organization',
			details: {
				email: 'pending@example.com',
				invitationId: 'invite-created',
				accessRequestId: 'pending-request-1'
			},
			severity: 'info'
		});
	});

	it('does not create or link an Access Request when the invite email already has a User Account', async () => {
		const ctx = createTestContext();
		const port = createOrganizationSettingsMemberManagementPort({
			existingUserAccount: { id: 'existing-user-1', email: 'member@example.com' }
		});

		await inviteOrganizationMembers(
			{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port },
			{
				emails: 'member@example.com',
				membershipRole: 'member',
				memberAccess: memberAccess({ memberPreset: 'viewer' }),
				actorEmail: 'actor@example.com'
			}
		);

		expect(port.userAccountLookups).toEqual(['member@example.com']);
		expect(port.accessRequestBridges).toEqual([]);
	});

	it('bridges new invitees into reviewed access', async () => {
		const ctx = createTestContext();
		const port = createOrganizationSettingsMemberManagementPort({
			existingUserAccount: null,
			accessRequestBridgeResult: { status: 'created', accessRequestId: 'access-request-1' },
			orgName: 'Alpha Company'
		});
		const delivery = createInvitationDeliveryPort('sent');

		await inviteOrganizationMembers(
			{
				auth: ctx.auth,
				audit: ctx.audit,
				notifications: ctx.notifications,
				settings: port,
				invitationDelivery: delivery
			},
			{
				emails: 'new.user@example.com',
				membershipRole: 'member',
				memberAccess: memberAccess({ memberPreset: 'viewer' }),
				actorEmail: 'actor@example.com',
				origin: 'https://trooptotask.test'
			}
		);

		expect(port.accessRequestBridges).toEqual([
			expect.objectContaining({
				organizationId: 'test-org',
				invitationId: 'invite-created',
				email: 'new.user@example.com',
				invitedBy: 'test-user'
			})
		]);
		expect(delivery.deliveries).toEqual([
			expect.objectContaining({
				email: 'new.user@example.com',
				requiresAccountSetup: true
			})
		]);
		expect(ctx.auditPort.events).toContainEqual({
			action: 'member.invite_access_request_created',
			resourceType: 'organization',
			details: {
				email: 'new.user@example.com',
				invitationId: 'invite-created',
				accessRequestId: 'access-request-1'
			},
			severity: 'info'
		});
	});

	it('reports a withdrawn invitation without blocking it again when the bridge finds it no longer pending', async () => {
		const ctx = createTestContext();
		const port = createOrganizationSettingsMemberManagementPort({
			existingUserAccount: null,
			accessRequestBridgeResult: { status: 'invitation-not-pending' }
		});
		const issuance = createAccountSetupIssuancePorts();

		const result = await inviteOrganizationMembers(
			{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port, ...issuance },
			{
				emails: 'new.user@example.com',
				membershipRole: 'member',
				memberAccess: memberAccess({ memberPreset: 'viewer' }),
				actorEmail: 'actor@example.com'
			}
		);
		expect(result.inviteResults).toMatchObject([{ email: 'new.user@example.com', status: 'failed' }]);

		expect(port.blockedInvitations).toEqual([]);
		expect(issuance.setupLinkRequests).toEqual([]);
		expect(ctx.auditPort.events).toContainEqual({
			action: 'member.invite_access_request_link_failed',
			resourceType: 'organization',
			details: {
				email: 'new.user@example.com',
				invitationId: 'invite-created',
				reason: 'invitation-not-pending',
				blocked: false
			},
			severity: 'warning'
		});
		expect(ctx.notificationPort.notifications).toEqual([]);
	});

	it('blocks the created invitation and fails when non-user Access Request linking fails', async () => {
		const ctx = createTestContext();
		const port = createOrganizationSettingsMemberManagementPort({
			existingUserAccount: null,
			accessRequestBridgeResult: { status: 'failed', message: 'access request store unavailable' }
		});

		const result = await inviteOrganizationMembers(
			{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port },
			{
				emails: 'new.user@example.com',
				membershipRole: 'member',
				memberAccess: memberAccess({ memberPreset: 'viewer' }),
				actorEmail: 'actor@example.com'
			}
		);
		expect(result.inviteResults).toMatchObject([{ email: 'new.user@example.com', status: 'failed' }]);

		expect(port.createdInvitations).toHaveLength(1);
		expect(port.blockedInvitations).toEqual([
			{
				organizationId: 'test-org',
				invitationId: 'invite-created',
				blockedBy: 'test-user',
				reason: 'access request store unavailable'
			}
		]);
		expect(ctx.auditPort.events).toContainEqual({
			action: 'member.invite_access_request_link_failed',
			resourceType: 'organization',
			details: {
				email: 'new.user@example.com',
				invitationId: 'invite-created',
				reason: 'access request store unavailable',
				blocked: true
			},
			severity: 'warning'
		});
		expect(ctx.notificationPort.notifications).toEqual([]);
	});

	it.each([
		{
			blockInvitationResult: { status: 'not-pending' } as const,
			severity: 'warning'
		},
		{
			blockInvitationResult: { status: 'failed', message: 'block write failed' } as const,
			severity: 'critical'
		}
	])(
		'reports a $blockInvitationResult.status cleanup block after Access Request linking fails',
		async ({ blockInvitationResult, severity }) => {
			const ctx = createTestContext();
			const port = createOrganizationSettingsMemberManagementPort({
				existingUserAccount: null,
				accessRequestBridgeResult: { status: 'failed', message: 'access request store unavailable' },
				blockInvitationResult
			});
			const issuance = createAccountSetupIssuancePorts();

			const result = await inviteOrganizationMembers(
				{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port, ...issuance },
				{
					emails: 'new.user@example.com',
					membershipRole: 'member',
					memberAccess: memberAccess({ memberPreset: 'viewer' }),
					actorEmail: 'actor@example.com'
				}
			);
			expect(result.inviteResults).toMatchObject([{ email: 'new.user@example.com', status: 'failed' }]);
			expect(issuance.setupLinkRequests).toEqual([]);
			expect(ctx.auditPort.events).toContainEqual({
				action: 'member.invite_access_request_link_failed',
				resourceType: 'organization',
				details: {
					email: 'new.user@example.com',
					invitationId: 'invite-created',
					reason: 'access request store unavailable',
					blocked: false
				},
				severity
			});
			expect(
				ctx.auditPort.events.filter((event) => event.action === 'member.invite_access_request_link_block_failed')
			).toEqual(
				blockInvitationResult.status === 'failed'
					? [
							{
								action: 'member.invite_access_request_link_block_failed',
								resourceType: 'organization',
								details: {
									email: 'new.user@example.com',
									invitationId: 'invite-created',
									reason: 'block write failed'
								},
								severity: 'critical'
							}
						]
					: []
			);
			expect(ctx.notificationPort.notifications).toEqual([]);
		}
	);

	it('issues and delivers an Account Setup Link for the bridged Access Request with no platform-admin action', async () => {
		const ctx = createTestContext();
		const port = createOrganizationSettingsMemberManagementPort({
			existingUserAccount: null,
			accessRequestBridgeResult: { status: 'created', accessRequestId: 'access-request-1' }
		});
		const issuance = createAccountSetupIssuancePorts();
		const delivery = createInvitationDeliveryPort('sent');

		const result = await inviteOrganizationMembers(
			{
				auth: ctx.auth,
				audit: ctx.audit,
				notifications: ctx.notifications,
				settings: port,
				invitationDelivery: delivery,
				...issuance
			},
			{
				emails: 'new.user@example.com',
				membershipRole: 'member',
				memberAccess: memberAccess({ memberPreset: 'viewer' }),
				actorEmail: 'actor@example.com'
			}
		);

		expect(result.inviteSuccess).toBe(true);
		expect(issuance.setupLinkRequests).toEqual(['access-request-1']);
		expect(issuance.setupDeliveries).toEqual([
			expect.objectContaining({
				accessRequestId: 'access-request-1',
				setupLinkId: 'setup-link-1',
				email: 'new.user@example.com',
				setupUrl: 'https://trooptotask.test/auth/setup-account?token=raw-setup-token'
			})
		]);
		expect(ctx.auditPort.events).toContainEqual(
			expect.objectContaining({
				action: 'access_request.account_setup_link_sent',
				resourceType: 'access_request',
				resourceId: 'access-request-1',
				details: expect.objectContaining({
					email: 'new.user@example.com',
					invitationId: 'invite-created',
					setupLinkId: 'setup-link-1'
				}),
				severity: 'info'
			})
		);
		expect(delivery.deliveries).toHaveLength(1);
		expect(port.blockedInvitations).toEqual([]);
	});

	it('issues a fresh setup link on every invite and audits the link it replaces', async () => {
		const ctx = createTestContext();
		const port = createOrganizationSettingsMemberManagementPort({
			existingUserAccount: null,
			accessRequestBridgeResult: { status: 'linked', accessRequestId: 'access-request-1' }
		});
		const issuance = createAccountSetupIssuancePorts({
			revokedLinkIds: ['setup-link-0']
		});

		await inviteOrganizationMembers(
			{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port, ...issuance },
			{
				emails: 'new.user@example.com',
				membershipRole: 'member',
				memberAccess: memberAccess({ memberPreset: 'viewer' }),
				actorEmail: 'actor@example.com'
			}
		);

		expect(issuance.setupLinkRequests).toEqual(['access-request-1']);
		expect(ctx.auditPort.events).toContainEqual(
			expect.objectContaining({
				action: 'account_setup.link_revoked',
				resourceType: 'account_setup_link',
				resourceId: 'setup-link-0',
				details: expect.objectContaining({
					accessRequestId: 'access-request-1',
					replacementSetupLinkId: 'setup-link-1',
					stateTransition: 'pending.replaced'
				})
			})
		);
	});

	it('keeps the invitation successful when setup link delivery fails', async () => {
		const ctx = createTestContext();
		const port = createOrganizationSettingsMemberManagementPort({ existingUserAccount: null });
		const issuance = createAccountSetupIssuancePorts({ deliveryStatus: 'failed' });
		const delivery = createInvitationDeliveryPort('sent');

		const result = await inviteOrganizationMembers(
			{
				auth: ctx.auth,
				audit: ctx.audit,
				notifications: ctx.notifications,
				settings: port,
				invitationDelivery: delivery,
				...issuance
			},
			{
				emails: 'new.user@example.com',
				membershipRole: 'member',
				memberAccess: memberAccess({ memberPreset: 'viewer' }),
				actorEmail: 'actor@example.com'
			}
		);

		expect(result).toMatchObject({
			inviteSuccess: true,
			inviteResults: [expect.objectContaining({ email: 'new.user@example.com', status: 'invited' })]
		});
		expect(port.blockedInvitations).toEqual([]);
		expect(ctx.notificationPort.notifications).toHaveLength(1);
		expect(ctx.auditPort.events).toContainEqual(
			expect.objectContaining({
				action: 'access_request.account_setup_link_delivery_failed',
				resourceId: 'access-request-1',
				severity: 'warning'
			})
		);
	});

	it('keeps the invitation successful when a sibling writer already created the setup link', async () => {
		const ctx = createTestContext();
		const port = createOrganizationSettingsMemberManagementPort({ existingUserAccount: null });
		const issuance = createAccountSetupIssuancePorts({ createResult: { status: 'concurrent-create' } });

		const result = await inviteOrganizationMembers(
			{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port, ...issuance },
			{
				emails: 'new.user@example.com',
				membershipRole: 'member',
				memberAccess: memberAccess({ memberPreset: 'viewer' }),
				actorEmail: 'actor@example.com'
			}
		);

		expect(result.inviteSuccess).toBe(true);
		expect(issuance.setupDeliveries).toEqual([]);
		expect(port.blockedInvitations).toEqual([]);
		expect(ctx.auditPort.events).toContainEqual({
			action: 'member.invite_account_setup_link_not_created',
			resourceType: 'organization',
			details: {
				email: 'new.user@example.com',
				invitationId: 'invite-created',
				accessRequestId: 'access-request-1',
				reason: 'concurrent-create'
			},
			severity: 'info'
		});
	});

	it('blocks the created invitation and fails when the setup link cannot be created', async () => {
		const ctx = createTestContext();
		const port = createOrganizationSettingsMemberManagementPort({ existingUserAccount: null });
		const issuance = createAccountSetupIssuancePorts({ createResult: { status: 'access-request-not-approved' } });

		const result = await inviteOrganizationMembers(
			{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port, ...issuance },
			{
				emails: 'new.user@example.com',
				membershipRole: 'member',
				memberAccess: memberAccess({ memberPreset: 'viewer' }),
				actorEmail: 'actor@example.com'
			}
		);
		expect(result.inviteResults).toMatchObject([{ email: 'new.user@example.com', status: 'failed' }]);

		expect(port.blockedInvitations).toEqual([
			{
				organizationId: 'test-org',
				invitationId: 'invite-created',
				blockedBy: 'test-user',
				reason: 'access-request-not-approved'
			}
		]);
		expect(ctx.auditPort.events).toContainEqual({
			action: 'member.invite_account_setup_link_not_created',
			resourceType: 'organization',
			details: {
				email: 'new.user@example.com',
				invitationId: 'invite-created',
				accessRequestId: 'access-request-1',
				reason: 'access-request-not-approved',
				blocked: true
			},
			severity: 'warning'
		});
		expect(ctx.notificationPort.notifications).toEqual([]);
	});

	it.each([
		{
			blockInvitationResult: { status: 'not-pending' } as const,
			severity: 'warning'
		},
		{
			blockInvitationResult: { status: 'failed', message: 'block write failed' } as const,
			severity: 'critical'
		}
	])(
		'reports a $blockInvitationResult.status cleanup block after setup link issuance fails',
		async ({ blockInvitationResult, severity }) => {
			const ctx = createTestContext();
			const port = createOrganizationSettingsMemberManagementPort({ existingUserAccount: null, blockInvitationResult });
			const issuance = createAccountSetupIssuancePorts({ createResult: { status: 'access-request-not-approved' } });

			const result = await inviteOrganizationMembers(
				{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port, ...issuance },
				{
					emails: 'new.user@example.com',
					membershipRole: 'member',
					memberAccess: memberAccess({ memberPreset: 'viewer' }),
					actorEmail: 'actor@example.com'
				}
			);
			expect(result.inviteResults).toMatchObject([{ email: 'new.user@example.com', status: 'failed' }]);
			expect(ctx.auditPort.events).toContainEqual({
				action: 'member.invite_account_setup_link_not_created',
				resourceType: 'organization',
				details: {
					email: 'new.user@example.com',
					invitationId: 'invite-created',
					accessRequestId: 'access-request-1',
					reason: 'access-request-not-approved',
					blocked: false
				},
				severity
			});
			expect(
				ctx.auditPort.events.filter((event) => event.action === 'member.invite_account_setup_link_block_failed')
			).toEqual(
				blockInvitationResult.status === 'failed'
					? [
							{
								action: 'member.invite_account_setup_link_block_failed',
								resourceType: 'organization',
								details: {
									email: 'new.user@example.com',
									invitationId: 'invite-created',
									reason: 'block write failed'
								},
								severity: 'critical'
							}
						]
					: []
			);
			expect(ctx.notificationPort.notifications).toEqual([]);
		}
	);

	it('does not issue a setup link when the invitee already has a User Account', async () => {
		const ctx = createTestContext();
		const port = createOrganizationSettingsMemberManagementPort({
			existingUserAccount: { id: 'existing-user-1', email: 'member@example.com' }
		});
		const issuance = createAccountSetupIssuancePorts();

		await inviteOrganizationMembers(
			{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port, ...issuance },
			{
				emails: 'member@example.com',
				membershipRole: 'member',
				memberAccess: memberAccess({ memberPreset: 'viewer' }),
				actorEmail: 'actor@example.com'
			}
		);

		expect(issuance.setupLinkRequests).toEqual([]);
		expect(issuance.setupDeliveries).toEqual([]);
	});

	it('allows owners to create scoped member invitations with an immutable access snapshot', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'owner-1',
				orgId: 'org-1',
				role: 'owner'
			}
		});
		const port = createOrganizationSettingsMemberManagementPort();

		await inviteOrganizationMembers(
			{
				auth: ctx.auth,
				audit: ctx.audit,
				notifications: ctx.notifications,
				settings: port,
				sensitiveActionAuthorizer: ctx.sensitiveActionAuthorizer
			},
			{
				emails: 'manager@example.com',
				membershipRole: 'member',
				memberAccess: memberAccess({
					memberPreset: 'viewer',
					capabilityOverrides: { personnel: 'configure' },
					scopeSet: { kind: 'groups', groupIds: ['22222222-2222-4222-8222-222222222222'] }
				}),
				actorEmail: 'owner@example.com'
			}
		);

		expect(port.createdInvitations).toEqual([
			{
				organizationId: 'org-1',
				email: 'manager@example.com',
				invitedBy: 'owner-1',
				role: 'member',
				memberPreset: 'viewer',
				capabilityOverrides: { personnel: 'configure' },
				accessScopeKind: 'groups',
				accessScopeGroupIds: ['22222222-2222-4222-8222-222222222222']
			}
		]);
		expect(ctx.auditPort.events).toEqual([
			{
				action: 'member.invite',
				resourceType: 'organization',
				record: 'm***@example.com',
				details: { role: 'member' }
			}
		]);
		expect(ctx.sensitiveActionAuthorizer.requests).toEqual([]);
	});

	it('queues invitation email delivery after creating the invitation without granting membership', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'actor-1',
				orgId: 'org-1'
			}
		});
		const port = createOrganizationSettingsMemberManagementPort({ orgName: 'Alpha Company' });
		const delivery = createInvitationDeliveryPort('sent');
		const rateLimiter = createInvitationRateLimiter({ limited: false, action: 'create' });

		const result = await inviteOrganizationMembers(
			{
				auth: ctx.auth,
				audit: ctx.audit,
				notifications: ctx.notifications,
				settings: port,
				invitationDelivery: delivery,
				invitationRateLimiter: rateLimiter
			},
			{
				emails: 'new.user@example.com',
				membershipRole: 'member',
				memberAccess: memberAccess({ memberPreset: 'viewer' }),
				actorEmail: 'actor@example.com',
				origin: 'https://trooptotask.test'
			}
		);

		expect(result).toMatchObject({
			inviteSuccess: true,
			inviteResults: [expect.objectContaining({ email: 'new.user@example.com', status: 'invited' })]
		});
		expect(delivery.deliveries).toEqual([
			{
				organizationId: 'org-1',
				invitationId: 'invite-created',
				email: 'new.user@example.com',
				organizationName: 'Alpha Company',
				invitedByEmail: 'actor@example.com',
				origin: 'https://trooptotask.test',
				requiresAccountSetup: false
			}
		]);
		expect(rateLimiter.checks).toEqual([
			{
				action: 'create',
				actorUserId: 'actor-1',
				organizationId: 'org-1',
				recipientEmail: 'new.user@example.com',
				invitationId: undefined
			}
		]);
		expect(ctx.auditPort.events).toContainEqual(
			expect.objectContaining({
				action: 'member.invite',
				record: 'n***@example.com'
			})
		);
		expect(ctx.auditPort.events).toContainEqual({
			action: 'member.invite_email_sent',
			resourceType: 'organization',
			details: {
				email: 'new.user@example.com',
				invitationId: 'invite-created',
				outboxId: 'outbox-1',
				deliveryMode: 'initial',
				rateLimit: expect.objectContaining({ action: 'create' })
			},
			severity: 'info'
		});
	});

	it('rate-limits invitation creation before creating another invitation or sending email', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'actor-1',
				orgId: 'org-1'
			}
		});
		const port = createOrganizationSettingsMemberManagementPort({ orgName: 'Alpha Company' });
		const delivery = createInvitationDeliveryPort('sent');
		const rateLimiter = createInvitationRateLimiter({ limited: true, retryAfterMs: 120_000, action: 'create' });

		const result = await inviteOrganizationMembers(
			{
				auth: ctx.auth,
				audit: ctx.audit,
				notifications: ctx.notifications,
				settings: port,
				invitationDelivery: delivery,
				invitationRateLimiter: rateLimiter
			},
			{
				emails: ' New.User@Example.Mil ',
				membershipRole: 'member',
				memberAccess: memberAccess({ memberPreset: 'viewer' }),
				actorEmail: 'actor@example.com',
				origin: 'https://trooptotask.test'
			}
		);
		expect(result.inviteResults).toMatchObject([{ email: 'new.user@example.mil', status: 'failed' }]);

		expect(rateLimiter.checks).toEqual([
			{
				action: 'create',
				actorUserId: 'actor-1',
				organizationId: 'org-1',
				recipientEmail: 'new.user@example.mil',
				invitationId: undefined
			}
		]);
		expect(port.createdInvitations).toEqual([]);
		expect(delivery.deliveries).toEqual([]);
		expect(ctx.auditPort.events).toContainEqual({
			action: 'member.invite_rate_limited',
			resourceType: 'organization',
			details: expect.objectContaining({
				email: 'new.user@example.mil',
				rateLimit: expect.objectContaining({
					action: 'create',
					retryAfterMs: 120_000
				})
			}),
			severity: 'warning'
		});
	});

	it('leaves the invitation intact and audit-visible when initial email delivery fails', async () => {
		const ctx = createTestContext();
		const port = createOrganizationSettingsMemberManagementPort({ orgName: 'Alpha Company' });
		const delivery = createInvitationDeliveryPort('failed');

		const result = await inviteOrganizationMembers(
			{
				auth: ctx.auth,
				audit: ctx.audit,
				notifications: ctx.notifications,
				settings: port,
				invitationDelivery: delivery
			},
			{
				emails: 'new.user@example.com',
				membershipRole: 'member',
				memberAccess: memberAccess({ memberPreset: 'viewer' }),
				actorEmail: 'actor@example.com',
				origin: 'https://trooptotask.test'
			}
		);

		expect(result).toHaveProperty('inviteSuccess', true);
		expect(port.createdInvitations).toHaveLength(1);
		expect(ctx.auditPort.events).toContainEqual({
			action: 'member.invite_email_delivery_failed',
			resourceType: 'organization',
			details: {
				email: 'new.user@example.com',
				invitationId: 'invite-created',
				outboxId: 'outbox-1',
				deliveryMode: 'initial'
			},
			severity: 'warning'
		});
	});

	it('resends a pending invitation without creating another pending invitation or changing the access snapshot', async () => {
		const ctx = createTestContext();
		const port = createOrganizationSettingsMemberManagementPort({ orgName: 'Alpha Company' });
		const delivery = createInvitationDeliveryPort('sent');
		const rateLimiter = createInvitationRateLimiter({ limited: false, action: 'resend' });

		const result = await resendOrganizationInvitation(
			{
				auth: ctx.auth,
				audit: ctx.audit,
				notifications: ctx.notifications,
				settings: port,
				invitationDelivery: delivery,
				invitationRateLimiter: rateLimiter
			},
			{
				inviteId: '11111111-1111-4111-8111-111111111111',
				actorEmail: 'actor@example.com',
				origin: 'https://trooptotask.test'
			}
		);

		expect(result).toEqual({
			success: true,
			inviteSuccess: true,
			inviteDeliveryStatus: 'sent',
			inviteMessage: 'Invitation email resent.'
		});
		expect(port.createdInvitations).toEqual([]);
		expect(ctx.notificationPort.notifications).toEqual([]);
		expect(delivery.deliveries).toEqual([
			expect.objectContaining({
				invitationId: '11111111-1111-4111-8111-111111111111',
				email: 'invitee@example.com',
				organizationName: 'Alpha Company'
			})
		]);
		expect(rateLimiter.checks).toEqual([
			{
				action: 'resend',
				actorUserId: 'test-user',
				organizationId: 'test-org',
				recipientEmail: 'invitee@example.com',
				invitationId: '11111111-1111-4111-8111-111111111111'
			}
		]);
		expect(ctx.auditPort.events).toContainEqual({
			action: 'member.invite_email_resent',
			resourceType: 'organization',
			details: {
				email: 'invitee@example.com',
				invitationId: '11111111-1111-4111-8111-111111111111',
				outboxId: 'outbox-1',
				deliveryMode: 'resend',
				rateLimit: expect.objectContaining({ action: 'resend' })
			},
			severity: 'info'
		});
	});

	it('keeps linked reviewed-access invitation resends on reviewed setup until setup completes', async () => {
		const ctx = createTestContext();
		const port = createOrganizationSettingsMemberManagementPort({
			existingUserAccount: { id: 'existing-user-1', email: 'invitee@example.com' },
			pendingInvitationRequiresAccountSetup: true,
			orgName: 'Alpha Company'
		});
		const delivery = createInvitationDeliveryPort('sent');

		await resendOrganizationInvitation(
			{
				auth: ctx.auth,
				audit: ctx.audit,
				notifications: ctx.notifications,
				settings: port,
				invitationDelivery: delivery
			},
			{
				inviteId: '11111111-1111-4111-8111-111111111111',
				actorEmail: 'actor@example.com',
				origin: 'https://trooptotask.test'
			}
		);

		expect(port.userAccountLookups).toContain('invitee@example.com');
		expect(delivery.deliveries).toEqual([
			expect.objectContaining({
				invitationId: '11111111-1111-4111-8111-111111111111',
				email: 'invitee@example.com',
				requiresAccountSetup: true
			})
		]);
		expect(ctx.auditPort.events).toContainEqual({
			action: 'member.invite_email_resent',
			resourceType: 'organization',
			details: {
				email: 'invitee@example.com',
				invitationId: '11111111-1111-4111-8111-111111111111',
				outboxId: 'outbox-1',
				deliveryMode: 'resend'
			},
			severity: 'info'
		});
	});

	it('rate-limits invitation resend before enqueueing another invitation email', async () => {
		const ctx = createTestContext();
		const port = createOrganizationSettingsMemberManagementPort({ orgName: 'Alpha Company' });
		const delivery = createInvitationDeliveryPort('sent');
		const rateLimiter = createInvitationRateLimiter({ limited: true, retryAfterMs: 90_000, action: 'resend' });

		await expect(
			resendOrganizationInvitation(
				{
					auth: ctx.auth,
					audit: ctx.audit,
					notifications: ctx.notifications,
					settings: port,
					invitationDelivery: delivery,
					invitationRateLimiter: rateLimiter
				},
				{
					inviteId: '11111111-1111-4111-8111-111111111111',
					actorEmail: 'actor@example.com',
					origin: 'https://trooptotask.test'
				}
			)
		).rejects.toMatchObject({
			status: 429,
			message: expect.any(String)
		});

		expect(rateLimiter.checks).toEqual([
			{
				action: 'resend',
				actorUserId: 'test-user',
				organizationId: 'test-org',
				recipientEmail: 'invitee@example.com',
				invitationId: '11111111-1111-4111-8111-111111111111'
			}
		]);
		expect(port.createdInvitations).toEqual([]);
		expect(delivery.deliveries).toEqual([]);
		expect(ctx.auditPort.events).toContainEqual({
			action: 'member.invite_resend_rate_limited',
			resourceType: 'organization',
			details: expect.objectContaining({
				email: 'invitee@example.com',
				invitationId: '11111111-1111-4111-8111-111111111111',
				rateLimit: expect.objectContaining({
					action: 'resend',
					retryAfterMs: 90_000
				})
			}),
			severity: 'warning'
		});
	});

	it('returns not found when resending a missing or non-actionable pending invitation', async () => {
		const ctx = createTestContext();
		const port = createOrganizationSettingsMemberManagementPort({ pendingInvitationById: null });
		const delivery = createInvitationDeliveryPort('sent');

		await expect(
			resendOrganizationInvitation(
				{
					auth: ctx.auth,
					audit: ctx.audit,
					notifications: ctx.notifications,
					settings: port,
					invitationDelivery: delivery
				},
				{
					inviteId: '11111111-1111-4111-8111-111111111111',
					actorEmail: 'actor@example.com',
					origin: 'https://trooptotask.test'
				}
			)
		).rejects.toMatchObject({
			status: 404,
			message: 'Pending invitation not found'
		});

		expect(port.pendingInvitationByIdLookups).toEqual([
			{ orgId: 'test-org', inviteId: '11111111-1111-4111-8111-111111111111' }
		]);
		expect(delivery.deliveries).toEqual([]);
	});

	it('distinguishes resend delivery failures in audit details', async () => {
		const ctx = createTestContext();
		const port = createOrganizationSettingsMemberManagementPort({ orgName: 'Alpha Company' });
		const delivery = createInvitationDeliveryPort('failed');

		const result = await resendOrganizationInvitation(
			{
				auth: ctx.auth,
				audit: ctx.audit,
				notifications: ctx.notifications,
				settings: port,
				invitationDelivery: delivery
			},
			{
				inviteId: '11111111-1111-4111-8111-111111111111',
				actorEmail: 'actor@example.com',
				origin: 'https://trooptotask.test'
			}
		);

		expect(result).toEqual({
			success: true,
			inviteSuccess: true,
			inviteDeliveryStatus: 'failed',
			inviteMessage: 'Invitation email delivery failed. The pending invitation is still intact and can be resent.'
		});
		expect(ctx.auditPort.events).toContainEqual({
			action: 'member.invite_email_resend_delivery_failed',
			resourceType: 'organization',
			details: {
				email: 'invitee@example.com',
				invitationId: '11111111-1111-4111-8111-111111111111',
				outboxId: 'outbox-1',
				deliveryMode: 'resend'
			},
			severity: 'warning'
		});
	});

	it('does not claim resend delivery succeeded when the delivery port is not configured', async () => {
		const ctx = createTestContext();
		const port = createOrganizationSettingsMemberManagementPort({ orgName: 'Alpha Company' });

		const result = await resendOrganizationInvitation(
			{
				auth: ctx.auth,
				audit: ctx.audit,
				notifications: ctx.notifications,
				settings: port
			},
			{
				inviteId: '11111111-1111-4111-8111-111111111111',
				actorEmail: 'actor@example.com',
				origin: 'https://trooptotask.test'
			}
		);

		expect(result).toEqual({
			success: true,
			inviteSuccess: true,
			inviteDeliveryStatus: 'not_configured',
			inviteMessage: 'Invitation email delivery is not configured.'
		});
	});
});

describe('revokeOrganizationInvitation', () => {
	it('revokes the invite through the settings boundary and records the audit event', async () => {
		const ctx = createTestContext({
			auth: {
				orgId: 'org-1'
			}
		});
		const port = createOrganizationSettingsMemberManagementPort();

		const result = await revokeOrganizationInvitation(
			{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port },
			{ inviteId: '11111111-1111-4111-8111-111111111111' }
		);

		expect(result).toEqual({ success: true, inviteSuccess: true, inviteMessage: 'Invitation revoked.' });
		expect(port.revokedInvitations).toEqual([{ orgId: 'org-1', inviteId: '11111111-1111-4111-8111-111111111111' }]);
		expect(ctx.auditPort.events).toEqual([
			{
				action: 'member.invite_revoked',
				resourceType: 'organization',
				resourceId: '11111111-1111-4111-8111-111111111111',
				record: 'i***@example.com',
				details: {}
			}
		]);
		expect(ctx.notificationPort.notifications).toEqual([
			{
				target: 'admins',
				orgId: 'org-1',
				excludeUserId: ctx.auth.userId,
				notification: {
					type: 'member_invite_revoked',
					title: 'Invitation Revoked',
					message: expect.any(String),
					link: '/org/org-1/settings/general'
				}
			}
		]);
	});

	it('leaves the Access Request row to the database grant so a re-invite revives setup', async () => {
		const ctx = createTestContext({ auth: { orgId: 'org-1' } });
		const port = createOrganizationSettingsMemberManagementPort({ existingUserAccount: null });
		const issuance = createAccountSetupIssuancePorts();

		await revokeOrganizationInvitation(
			{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port },
			{ inviteId: '11111111-1111-4111-8111-111111111111' }
		);

		expect(port.accessRequestBridges).toEqual([]);
		expect(issuance.setupLinkRequests).toEqual([]);

		await inviteOrganizationMembers(
			{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port, ...issuance },
			{
				emails: 'invitee@example.com',
				membershipRole: 'member',
				memberAccess: memberAccess({ memberPreset: 'viewer' }),
				actorEmail: 'actor@example.com'
			}
		);

		expect(port.accessRequestBridges).toHaveLength(1);
		expect(issuance.setupLinkRequests).toEqual(['access-request-1']);
		expect(port.blockedInvitations).toEqual([]);
	});

	it('surfaces expired invitations without revoking terminal history', async () => {
		const ctx = createTestContext();
		const port = createOrganizationSettingsMemberManagementPort({
			revokeInvitationResult: { status: 'expired', email: 'invitee@example.com' }
		});

		await expect(
			revokeOrganizationInvitation(
				{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port },
				{ inviteId: '11111111-1111-4111-8111-111111111111' }
			)
		).rejects.toMatchObject({
			status: 400,
			message: 'Invitation has expired'
		});
		expect(ctx.notificationPort.notifications).toEqual([
			{
				target: 'admins',
				orgId: ctx.auth.orgId,
				excludeUserId: ctx.auth.userId,
				notification: {
					type: 'member_invite_expired',
					title: 'Invitation Expired',
					message: expect.any(String),
					link: `/org/${ctx.auth.orgId}/settings/general`
				}
			}
		]);
	});

	it.each([
		['not_found', 404, 'Invitation not found'],
		['already_accepted', 400, 'Invitation has already been accepted'],
		['already_declined', 400, 'Invitation has already been declined']
	] as const)('maps %s revoke statuses to clear action failures', async (status, expectedStatus, message) => {
		const ctx = createTestContext();
		const port = createOrganizationSettingsMemberManagementPort({
			revokeInvitationResult: { status, email: 'invitee@example.com' }
		});

		await expect(
			revokeOrganizationInvitation(
				{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port },
				{ inviteId: '11111111-1111-4111-8111-111111111111' }
			)
		).rejects.toMatchObject({
			status: expectedStatus,
			message
		});
	});
});

describe('invitation credential and governance boundaries', () => {
	it.each([
		['sent', 'sent'],
		['failed', 'failed'],
		['sent_recording_failed', 'sent']
	] as const)(
		'resend with %s delivery never issues setup credentials or changes the invitation grant',
		async (deliveryStatus, expectedStatus) => {
			const ctx = createTestContext();
			const settings = createOrganizationSettingsMemberManagementPort({
				existingUserAccount: null,
				pendingInvitationRequiresAccountSetup: true
			});
			const issuance = createAccountSetupIssuancePorts();
			const delivery = createInvitationDeliveryPort(deliveryStatus);
			const ports = {
				auth: ctx.auth,
				audit: ctx.audit,
				notifications: ctx.notifications,
				settings,
				...issuance,
				invitationDelivery: delivery
			};
			expect(
				await resendOrganizationInvitation(ports, {
					inviteId: '11111111-1111-4111-8111-111111111111',
					actorEmail: 'owner@example.com',
					origin: INVITE_ORIGIN
				})
			).toMatchObject({
				inviteSuccess: true,
				inviteDeliveryStatus: expectedStatus
			});
			expect(ctx.auditPort.events).toEqual(
				expect.arrayContaining([
					expect.objectContaining({
						action:
							deliveryStatus === 'failed' ? 'member.invite_email_resend_delivery_failed' : 'member.invite_email_resent',
						severity: deliveryStatus === 'sent' ? 'info' : 'warning',
						...(deliveryStatus === 'sent_recording_failed'
							? { details: expect.objectContaining({ recordingFailed: true }) }
							: {})
					})
				])
			);
			expect(issuance.setupLinkRequests).toEqual([]);
			expect(issuance.setupDeliveries).toEqual([]);
			expect(settings.accessRequestBridges).toEqual([]);
			expect(settings.createdInvitations).toEqual([]);
			expect(settings.updatedMemberships).toEqual([]);
			expect(delivery.deliveries).toEqual([expect.objectContaining({ requiresAccountSetup: true })]);
		}
	);

	it.each(['resend', 'revoke'] as const)(
		'denies ordinary members attempting to %s invitations before lookup or delivery',
		async (action) => {
			const ctx = createTestContext({ auth: { userId: 'member', orgId: 'org-a', role: 'member' } });
			const settings = createOrganizationSettingsMemberManagementPort();
			const delivery = createInvitationDeliveryPort('sent');
			const ports = {
				auth: ctx.auth,
				audit: ctx.audit,
				notifications: ctx.notifications,
				settings,
				invitationDelivery: delivery
			};
			await expect(
				(action === 'resend' ? resendOrganizationInvitation : revokeOrganizationInvitation)(ports, {
					inviteId: '11111111-1111-4111-8111-111111111111',
					actorEmail: 'member@example.com',
					origin: INVITE_ORIGIN
				})
			).rejects.toMatchObject({ status: 403 });
			expect(settings.pendingInvitationByIdLookups).toEqual([]);
			expect(settings.revokedInvitations).toEqual([]);
			expect(delivery.deliveries).toEqual([]);
		}
	);
});
