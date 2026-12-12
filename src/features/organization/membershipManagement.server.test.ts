import { createClient } from '@supabase/supabase-js';
import { createSupabaseOrgSettingsMemberManagementPort } from './memberManagementProvider.server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createSupabaseSensitiveActionAuthorizer } from '$features/identity/index.server';
import { createTestContext } from '$lib/server/adapters/testContext.test-support';
import type { FeatureKey } from '$lib/access/featureSwitches';
import type { TargetMemberAccessCommand } from '$lib/access/memberAccessCommands';
import { memberAccessFixture as memberAccess } from './authWorkflowFixtures.test-support';
import {
	leaveOrganization,
	removeOrganizationMember,
	setOrganizationMemberName,
	updateOrganizationMemberAccess
} from './membershipManagement.server';
import {
	createOrganizationSettingsMemberManagementPort,
	ORGANIZATION_GROUP_ID,
	FOREIGN_GROUP_ID
} from './memberManagement.test-support';

beforeEach(() => {
	vi.stubEnv('APP_PUBLIC_ORIGIN', 'https://trooptotask.test');
});

describe('removeOrganizationMember', () => {
	it('denies high-access members who are not admin or owner before removing memberships', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'actor-1',
				orgId: 'org-1',
				role: 'member'
			}
		});
		const port = createOrganizationSettingsMemberManagementPort({
			membership: {
				userId: 'member-1',
				role: 'member',
				email: 'member@example.com'
			}
		});

		await expect(
			removeOrganizationMember(
				{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port },
				{
					membershipId: '11111111-1111-4111-8111-111111111111',
					actorEmail: 'actor@example.com'
				}
			)
		).rejects.toMatchObject({
			status: 403,
			message: expect.any(String)
		});

		expect(port.membershipLookups).toEqual([]);
		expect(port.removedMemberships).toEqual([]);
		expect(ctx.auditPort.events).toEqual([
			{
				action: 'policy.denied',
				resourceType: 'organization',
				details: {
					policyAction: 'organization.removeMember',
					reasonCode: 'denied:governance-role'
				},
				severity: 'warning'
			}
		]);
	});

	it('rejects removing the current actor from the organization', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'actor-1'
			}
		});
		const port = createOrganizationSettingsMemberManagementPort({
			membership: {
				userId: 'actor-1',
				role: 'member',
				email: 'actor@example.com'
			}
		});

		await expect(
			removeOrganizationMember(
				{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port },
				{
					membershipId: '11111111-1111-4111-8111-111111111111',
					actorEmail: 'actor@example.com'
				}
			)
		).rejects.toMatchObject({
			status: 400,
			message: expect.any(String)
		});

		expect(port.removedMemberships).toEqual([]);
	});

	it('preserves high-privilege membership until suspension is verifiably clear on retry', async () => {
		const ctx = createTestContext({ auth: { userId: 'owner-1', orgId: 'org-1', role: 'owner' } });
		const settings = createOrganizationSettingsMemberManagementPort({
			membership: { userId: 'admin-1', role: 'admin', email: 'admin@example.com', canManageMembers: true }
		});
		const rpc = vi.fn().mockResolvedValue({ data: null, error: null });
		const ports = {
			auth: ctx.auth,
			audit: ctx.audit,
			notifications: ctx.notifications,
			settings,
			sensitiveActionAuthorizer: createSupabaseSensitiveActionAuthorizer({
				authenticatedUserId: 'owner-1',
				supabase: {
					auth: {
						mfa: {
							getAuthenticatorAssuranceLevel: vi.fn().mockResolvedValue({
								data: {
									currentLevel: 'aal1',
									nextLevel: 'aal1',
									currentAuthenticationMethods: [{ method: 'password', timestamp: 1779451140 }]
								},
								error: null
							})
						}
					},
					rpc
				} as never,
				session: {
					access_token: 'verified-request-token',
					expires_at: 1779454800,
					user: { id: 'owner-1', last_sign_in_at: '2026-05-22T11:59:00Z' }
				} as never,
				now: () => new Date('2026-05-22T12:00:00Z')
			})
		};
		const execute = () =>
			removeOrganizationMember(ports, {
				membershipId: '11111111-1111-4111-8111-111111111111',
				actorEmail: 'owner@example.com'
			});
		await expect(execute()).rejects.toMatchObject({
			status: 403,
			reason: 'denied.suspensionStatusUnavailable',
			requiresStepUp: false,
			stepUpPath: null
		});
		expect(settings.removedMemberships).toEqual([]);
		expect(ctx.notificationPort.notifications).toEqual([]);
		expect(ctx.auditPort.events).toContainEqual(
			expect.objectContaining({ action: 'member.high_privilege_remove_authorization_denied' })
		);

		rpc.mockResolvedValue({ data: false, error: null });
		await expect(execute()).resolves.toEqual({ success: true });
		expect(settings.removedMemberships).toEqual([
			{ orgId: 'org-1', membershipId: '11111111-1111-4111-8111-111111111111' }
		]);
	});

	it('requires recent assurance before removing high-privilege members', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'owner-1',
				orgId: 'org-1',
				role: 'owner'
			},
			sensitiveActionDecision: {
				allowed: false,
				reason: 'denied.staleSession',
				requiresStepUp: true
			}
		});
		const port = createOrganizationSettingsMemberManagementPort({
			membership: {
				userId: 'admin-1',
				role: 'admin',
				email: 'admin@example.com',
				canManageMembers: true
			}
		});

		await expect(
			removeOrganizationMember(
				{
					auth: ctx.auth,
					audit: ctx.audit,
					notifications: ctx.notifications,
					settings: port,
					sensitiveActionAuthorizer: ctx.sensitiveActionAuthorizer
				},
				{
					membershipId: '11111111-1111-4111-8111-111111111111',
					actorEmail: 'owner@example.com'
				}
			)
		).rejects.toMatchObject({
			status: 403,
			message: expect.any(String)
		});

		expect(port.removedMemberships).toEqual([]);
		expect(ctx.auditPort.events).toEqual([
			{
				action: 'member.high_privilege_remove_authorization_denied',
				resourceType: 'organization',
				resourceId: '11111111-1111-4111-8111-111111111111',
				details: {
					membershipId: '11111111-1111-4111-8111-111111111111',
					targetRole: 'admin',
					targetCanManageMembers: true,
					sensitiveAction: expect.objectContaining({
						action: 'organization.member.removeHighPrivilege',
						reason: 'denied.staleSession',
						requiresStepUp: true
					})
				},
				severity: 'warning'
			}
		]);
	});

	it('allows recent high-privilege member removal and audits the sensitive action', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'owner-1',
				orgId: 'org-1',
				role: 'owner'
			}
		});
		const port = createOrganizationSettingsMemberManagementPort({
			membership: {
				userId: 'manager-1',
				role: 'member',
				email: 'manager@example.com',
				canManageMembers: true
			}
		});

		const result = await removeOrganizationMember(
			{
				auth: ctx.auth,
				audit: ctx.audit,
				notifications: ctx.notifications,
				settings: port,
				sensitiveActionAuthorizer: ctx.sensitiveActionAuthorizer
			},
			{
				membershipId: '11111111-1111-4111-8111-111111111111',
				actorEmail: 'owner@example.com'
			}
		);

		expect(result).toEqual({ success: true });
		expect(port.removedMemberships).toEqual([{ orgId: 'org-1', membershipId: '11111111-1111-4111-8111-111111111111' }]);
		expect(ctx.auditPort.events).toContainEqual({
			action: 'member.removed',
			resourceType: 'organization',
			resourceId: '11111111-1111-4111-8111-111111111111',
			record: 'm***@example.com',
			details: {}
		});
	});

	it('refuses an admin removing another admin without asking them to re-authenticate', async () => {
		const ctx = createTestContext({
			auth: { userId: 'admin-actor', orgId: 'org-1', role: 'admin' }
		});
		const port = createOrganizationSettingsMemberManagementPort({
			membership: { userId: 'admin-2', role: 'admin', email: 'admin2@example.com', canManageMembers: true }
		});

		await expect(
			removeOrganizationMember(
				{
					auth: ctx.auth,
					audit: ctx.audit,
					notifications: ctx.notifications,
					settings: port,
					sensitiveActionAuthorizer: ctx.sensitiveActionAuthorizer
				},
				{
					membershipId: '11111111-1111-4111-8111-111111111111',
					actorEmail: 'admin@example.com'
				}
			)
		).rejects.toMatchObject({ status: 403 });

		expect(port.removedMemberships).toEqual([]);
		expect(ctx.sensitiveActionAuthorizer.requests).toEqual([]);
		expect(ctx.notificationPort.notifications).toEqual([]);
		expect(ctx.auditPort.events.map((event) => event.action)).toEqual(['policy.denied']);
	});

	it('lets the owner remove an admin after recent assurance', async () => {
		const ctx = createTestContext({
			auth: { userId: 'owner-1', orgId: 'org-1', role: 'owner' }
		});
		const port = createOrganizationSettingsMemberManagementPort({
			membership: { userId: 'admin-2', role: 'admin', email: 'admin2@example.com', canManageMembers: true }
		});

		const result = await removeOrganizationMember(
			{
				auth: ctx.auth,
				audit: ctx.audit,
				notifications: ctx.notifications,
				settings: port,
				sensitiveActionAuthorizer: ctx.sensitiveActionAuthorizer
			},
			{
				membershipId: '11111111-1111-4111-8111-111111111111',
				actorEmail: 'owner@example.com'
			}
		);

		expect(result).toEqual({ success: true });
		expect(port.removedMemberships).toEqual([{ orgId: 'org-1', membershipId: '11111111-1111-4111-8111-111111111111' }]);
		expect(ctx.sensitiveActionAuthorizer.requests).toHaveLength(1);
		expect(ctx.auditPort.events.map((event) => event.action)).toEqual(['member.removed']);
	});

	it('lets an admin remove an ordinary member', async () => {
		const ctx = createTestContext({
			auth: { userId: 'admin-actor', orgId: 'org-1', role: 'admin' }
		});
		const port = createOrganizationSettingsMemberManagementPort({
			membership: { userId: 'member-1', role: 'member', email: 'member@example.com' }
		});

		const result = await removeOrganizationMember(
			{
				auth: ctx.auth,
				audit: ctx.audit,
				notifications: ctx.notifications,
				settings: port,
				sensitiveActionAuthorizer: ctx.sensitiveActionAuthorizer
			},
			{
				membershipId: '11111111-1111-4111-8111-111111111111',
				actorEmail: 'admin@example.com'
			}
		);

		expect(result).toEqual({ success: true });
		expect(port.removedMemberships).toEqual([{ orgId: 'org-1', membershipId: '11111111-1111-4111-8111-111111111111' }]);
		expect(ctx.sensitiveActionAuthorizer.requests).toEqual([]);
		expect(ctx.auditPort.events.map((event) => event.action)).toEqual(['member.removed']);
	});

	it('removes the membership, audits it, and sends the existing notifications', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'actor-1',
				orgId: 'org-1'
			}
		});
		const port = createOrganizationSettingsMemberManagementPort({
			membership: {
				userId: 'member-1',
				role: 'member',
				email: 'member@example.com'
			},
			orgName: 'Alpha Company'
		});

		const result = await removeOrganizationMember(
			{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port },
			{
				membershipId: '11111111-1111-4111-8111-111111111111',
				actorEmail: 'actor@example.com'
			}
		);

		expect(result).toEqual({ success: true });
		expect(port.membershipLookups).toEqual([{ orgId: 'org-1', membershipId: '11111111-1111-4111-8111-111111111111' }]);
		expect(port.removedMemberships).toEqual([{ orgId: 'org-1', membershipId: '11111111-1111-4111-8111-111111111111' }]);
		expect(ctx.auditPort.events).toEqual([
			{
				action: 'member.removed',
				resourceType: 'organization',
				resourceId: '11111111-1111-4111-8111-111111111111',
				record: 'm***@example.com',
				details: {}
			}
		]);
		expect(ctx.notificationPort.notifications).toEqual([
			{
				target: 'user',
				orgId: 'org-1',
				userId: 'member-1',
				notification: {
					type: 'member_removed',
					title: expect.any(String),
					message: 'You have been removed from "Alpha Company".'
				}
			},
			{
				target: 'admins',
				orgId: 'org-1',
				excludeUserId: 'actor-1',
				notification: {
					type: 'member_removed',
					title: 'Member Removed',
					message: expect.any(String),
					link: '/org/org-1/settings/general'
				}
			}
		]);
	});

	it('rejects a missing membership without writing or reporting a removal', async () => {
		const ctx = createTestContext();
		const port = createOrganizationSettingsMemberManagementPort();
		await expect(
			removeOrganizationMember(
				{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port },
				{
					membershipId: '11111111-1111-4111-8111-111111111111'
				}
			)
		).rejects.toMatchObject({ status: 404, message: 'Membership not found' });
		expect(port.removedMemberships).toEqual([]);
		expect(ctx.notificationPort.notifications).toEqual([]);
		expect(ctx.auditPort.events).toEqual([]);
	});
});

describe('leaveOrganization', () => {
	it('lets a non-owner member remove their own membership and notifies admins', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'actor-1',
				orgId: 'org-1',
				role: 'member'
			}
		});
		const port = createOrganizationSettingsMemberManagementPort({
			membership: {
				userId: 'actor-1',
				role: 'member',
				email: 'actor@example.com'
			},
			orgName: 'Alpha Company'
		});

		const result = await leaveOrganization(
			{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port },
			{
				membershipId: '11111111-1111-4111-8111-111111111111',
				confirmation: 'YES',
				actorEmail: 'actor@example.com'
			}
		);

		expect(result).toEqual({ success: true });
		expect(port.membershipLookups).toEqual([{ orgId: 'org-1', membershipId: '11111111-1111-4111-8111-111111111111' }]);
		expect(port.removedMemberships).toEqual([{ orgId: 'org-1', membershipId: '11111111-1111-4111-8111-111111111111' }]);
		expect(ctx.auditPort.events).toEqual([
			{
				action: 'member.left',
				resourceType: 'organization',
				resourceId: '11111111-1111-4111-8111-111111111111',
				details: {}
			}
		]);
		expect(ctx.notificationPort.notifications).toEqual([
			{
				target: 'admins',
				orgId: 'org-1',
				excludeUserId: 'actor-1',
				notification: {
					type: 'member_left',
					title: expect.any(String),
					message: '"actor@example.com" left "Alpha Company".',
					link: '/org/org-1/settings/general'
				}
			}
		]);
	});

	it('requires typed confirmation before leaving an organization', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'actor-1',
				orgId: 'org-1',
				role: 'member'
			}
		});
		const port = createOrganizationSettingsMemberManagementPort({
			membership: {
				userId: 'actor-1',
				role: 'member',
				email: 'actor@example.com'
			}
		});

		await expect(
			leaveOrganization(
				{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port },
				{
					membershipId: '11111111-1111-4111-8111-111111111111',
					confirmation: 'yes',
					actorEmail: 'actor@example.com'
				}
			)
		).rejects.toMatchObject({
			status: 400,
			message: expect.any(String)
		});

		expect(port.membershipLookups).toEqual([]);
		expect(port.removedMemberships).toEqual([]);
	});

	it('blocks organization owners before removing their membership', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'owner-1',
				orgId: 'org-1',
				role: 'owner'
			}
		});
		const port = createOrganizationSettingsMemberManagementPort({
			membership: {
				userId: 'owner-1',
				role: 'owner',
				email: 'owner@example.com'
			}
		});

		await expect(
			leaveOrganization(
				{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port },
				{
					membershipId: '11111111-1111-4111-8111-111111111111',
					confirmation: 'YES',
					actorEmail: 'owner@example.com'
				}
			)
		).rejects.toMatchObject({
			status: 400,
			message: expect.any(String)
		});

		expect(port.removedMemberships).toEqual([]);
		expect(ctx.notificationPort.notifications).toEqual([]);
	});

	it('rejects attempts to leave with another member membership id', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'actor-1',
				orgId: 'org-1',
				role: 'member'
			}
		});
		const port = createOrganizationSettingsMemberManagementPort({
			membership: {
				userId: 'member-2',
				role: 'member',
				email: 'member2@example.com'
			}
		});

		await expect(
			leaveOrganization(
				{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port },
				{
					membershipId: '11111111-1111-4111-8111-111111111111',
					confirmation: 'YES',
					actorEmail: 'actor@example.com'
				}
			)
		).rejects.toMatchObject({
			status: 403,
			message: expect.any(String)
		});

		expect(port.removedMemberships).toEqual([]);
		expect(ctx.auditPort.events).toEqual([
			{
				action: 'policy.denied',
				resourceType: 'organization',
				details: {
					policyAction: 'identity.leaveOrganization',
					reasonCode: 'denied:not-resource-owner'
				},
				severity: 'warning'
			}
		]);
	});
});

describe('updateOrganizationMemberAccess', () => {
	it('rejects Group scopes naming groups outside the organization before updating access', async () => {
		const ctx = createTestContext({ auth: { userId: 'actor-1', orgId: 'org-1', role: 'admin' } });
		const port = createOrganizationSettingsMemberManagementPort({
			membership: { userId: 'member-1', role: 'member', email: 'member@example.com' },
			organizationGroupIds: [ORGANIZATION_GROUP_ID]
		});

		await expect(
			updateOrganizationMemberAccess(
				{
					auth: ctx.auth,
					audit: ctx.audit,
					notifications: ctx.notifications,
					settings: port,
					disabledFeatures: ctx.disabledFeatures
				},
				{
					membershipId: '11111111-1111-4111-8111-111111111111',
					membershipRole: 'member',
					memberAccess: memberAccess({ scopeSet: { kind: 'groups', groupIds: [FOREIGN_GROUP_ID] } }),
					actorEmail: 'actor@example.com'
				}
			)
		).rejects.toMatchObject({ status: 400, message: expect.any(String) });

		expect(port.updatedMemberships).toEqual([]);
	});

	it('rejects member access updates without a submitted Member Preset before updating access', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'actor-1',
				orgId: 'org-1',
				role: 'admin'
			}
		});
		const port = createOrganizationSettingsMemberManagementPort({
			membership: {
				userId: 'member-1',
				role: 'member',
				email: 'member@example.com'
			}
		});

		await expect(
			updateOrganizationMemberAccess(
				{
					auth: ctx.auth,
					audit: ctx.audit,
					notifications: ctx.notifications,
					settings: port,
					disabledFeatures: ctx.disabledFeatures
				},
				{
					membershipId: '11111111-1111-4111-8111-111111111111',
					membershipRole: 'member',
					actorEmail: 'actor@example.com'
				}
			)
		).rejects.toMatchObject({
			status: 400,
			message: 'Member preset is required'
		});

		expect(port.updatedMemberships).toEqual([]);
	});

	it('denies admins before granting another member admin access', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'actor-1',
				orgId: 'org-1',
				role: 'admin'
			}
		});
		const port = createOrganizationSettingsMemberManagementPort({
			membership: {
				userId: 'member-1',
				role: 'member',
				email: 'member@example.com'
			}
		});

		await expect(
			updateOrganizationMemberAccess(
				{
					auth: ctx.auth,
					audit: ctx.audit,
					notifications: ctx.notifications,
					settings: port,
					disabledFeatures: ctx.disabledFeatures
				},
				{
					membershipId: '11111111-1111-4111-8111-111111111111',
					membershipRole: 'admin',
					actorEmail: 'actor@example.com'
				}
			)
		).rejects.toMatchObject({
			status: 403,
			message: expect.any(String)
		});

		expect(port.updatedMemberships).toEqual([]);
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

	it('denies high-access members who are not admin or owner before updating access', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'actor-1',
				orgId: 'org-1',
				role: 'member'
			}
		});
		const port = createOrganizationSettingsMemberManagementPort({
			membership: {
				userId: 'member-1',
				role: 'member',
				email: 'member@example.com'
			}
		});

		await expect(
			updateOrganizationMemberAccess(
				{
					auth: ctx.auth,
					audit: ctx.audit,
					notifications: ctx.notifications,
					settings: port,
					disabledFeatures: ctx.disabledFeatures
				},
				{
					membershipId: '11111111-1111-4111-8111-111111111111',
					membershipRole: 'member',
					memberAccess: memberAccess(),
					actorEmail: 'actor@example.com'
				}
			)
		).rejects.toMatchObject({
			status: 403,
			message: expect.any(String)
		});

		expect(port.updatedMemberships).toEqual([]);
		expect(ctx.auditPort.events).toEqual([
			{
				action: 'policy.denied',
				resourceType: 'organization',
				details: {
					policyAction: 'organization.updateMemberAccess',
					reasonCode: 'denied:governance-role'
				},
				severity: 'warning'
			}
		]);
	});

	it('blocks owner access changes before auth escalation checks', async () => {
		const ctx = createTestContext();
		const port = createOrganizationSettingsMemberManagementPort({
			membership: {
				userId: 'owner-1',
				role: 'owner',
				email: 'owner@example.com'
			}
		});

		await expect(
			updateOrganizationMemberAccess(
				{
					auth: ctx.auth,
					audit: ctx.audit,
					notifications: ctx.notifications,
					settings: port,
					disabledFeatures: ctx.disabledFeatures
				},
				{
					membershipId: '11111111-1111-4111-8111-111111111111',
					membershipRole: 'admin',
					actorEmail: 'actor@example.com'
				}
			)
		).rejects.toMatchObject({
			status: 400,
			message: 'Cannot modify owner access'
		});

		expect(port.updatedMemberships).toEqual([]);
	});

	it('returns not found before updating access for stale memberships', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'owner-1',
				orgId: 'org-1',
				role: 'owner'
			}
		});
		const port = createOrganizationSettingsMemberManagementPort({ membership: null });

		await expect(
			updateOrganizationMemberAccess(
				{
					auth: ctx.auth,
					audit: ctx.audit,
					notifications: ctx.notifications,
					settings: port,
					sensitiveActionAuthorizer: ctx.sensitiveActionAuthorizer,
					disabledFeatures: ctx.disabledFeatures
				},
				{
					membershipId: '11111111-1111-4111-8111-111111111111',
					membershipRole: 'member',
					memberAccess: memberAccess(),
					actorEmail: 'owner@example.com'
				}
			)
		).rejects.toMatchObject({
			status: 404,
			message: 'Membership not found'
		});

		expect(port.membershipLookups).toEqual([{ orgId: 'org-1', membershipId: '11111111-1111-4111-8111-111111111111' }]);
		expect(port.updatedMemberships).toEqual([]);
		expect(ctx.auditPort.events).toEqual([]);
	});

	it('requires recent assurance before granting admin access', async () => {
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
		const port = createOrganizationSettingsMemberManagementPort({
			membership: {
				userId: 'member-1',
				role: 'member',
				email: 'member@example.com'
			}
		});

		await expect(
			updateOrganizationMemberAccess(
				{
					auth: ctx.auth,
					audit: ctx.audit,
					notifications: ctx.notifications,
					settings: port,
					sensitiveActionAuthorizer: ctx.sensitiveActionAuthorizer,
					disabledFeatures: ctx.disabledFeatures
				},
				{
					membershipId: '11111111-1111-4111-8111-111111111111',
					membershipRole: 'admin',
					actorEmail: 'owner@example.com'
				}
			)
		).rejects.toMatchObject({
			status: 403,
			message: expect.any(String)
		});

		expect(port.updatedMemberships).toEqual([]);
		expect(ctx.auditPort.events).toEqual([
			{
				action: 'member.high_privilege_update_authorization_denied',
				resourceType: 'organization',
				resourceId: '11111111-1111-4111-8111-111111111111',
				details: {
					membershipId: '11111111-1111-4111-8111-111111111111',
					currentRole: 'member',
					targetRole: 'admin',
					currentCanManageMembers: null,
					targetCanManageMembers: true,
					sensitiveAction: expect.objectContaining({
						action: 'organization.member.updateHighPrivilege',
						reason: 'denied.staleSession',
						requiresStepUp: true
					})
				},
				severity: 'warning'
			}
		]);
	});

	it('requires recent assurance before revoking admin access', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'owner-1',
				orgId: 'org-1',
				role: 'owner'
			},
			sensitiveActionDecision: {
				allowed: false,
				reason: 'denied.staleSession',
				requiresStepUp: true
			}
		});
		const port = createOrganizationSettingsMemberManagementPort({
			membership: {
				userId: 'admin-1',
				role: 'admin',
				email: 'admin@example.com',
				canManageMembers: true
			}
		});

		await expect(
			updateOrganizationMemberAccess(
				{
					auth: ctx.auth,
					audit: ctx.audit,
					notifications: ctx.notifications,
					settings: port,
					sensitiveActionAuthorizer: ctx.sensitiveActionAuthorizer,
					disabledFeatures: ctx.disabledFeatures
				},
				{
					membershipId: '11111111-1111-4111-8111-111111111111',
					membershipRole: 'member',
					memberAccess: memberAccess({ memberPreset: 'viewer' }),
					actorEmail: 'owner@example.com'
				}
			)
		).rejects.toMatchObject({ status: 403 });

		expect(port.updatedMemberships).toEqual([]);
		expect(ctx.auditPort.events).toContainEqual(
			expect.objectContaining({
				action: 'member.high_privilege_update_authorization_denied',
				details: expect.objectContaining({
					currentRole: 'admin',
					targetRole: 'member',
					sensitiveAction: expect.objectContaining({
						action: 'organization.member.updateHighPrivilege',
						reason: 'denied.staleSession'
					})
				})
			})
		);
	});

	it('does not require step-up for member feature-lane updates', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'owner-1',
				orgId: 'org-1',
				role: 'owner'
			}
		});
		const port = createOrganizationSettingsMemberManagementPort({
			membership: {
				userId: 'member-1',
				role: 'member',
				email: 'member@example.com',
				canManageMembers: false
			}
		});

		const result = await updateOrganizationMemberAccess(
			{
				auth: ctx.auth,
				audit: ctx.audit,
				notifications: ctx.notifications,
				settings: port,
				sensitiveActionAuthorizer: ctx.sensitiveActionAuthorizer,
				disabledFeatures: ctx.disabledFeatures
			},
			{
				membershipId: '11111111-1111-4111-8111-111111111111',
				membershipRole: 'member',
				memberAccess: memberAccess(),
				actorEmail: 'owner@example.com'
			}
		);

		expect(result).toEqual({ accessSuccess: true });
		expect(ctx.sensitiveActionAuthorizer.requests).toEqual([]);
		expect(port.updatedMemberships).toEqual([
			expect.objectContaining({
				role: 'member'
			})
		]);
	});

	it('requires owner rights for admin changes, updates the membership, and sends the role-change notification', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'actor-1',
				orgId: 'org-1'
			}
		});
		const port = createOrganizationSettingsMemberManagementPort({
			membership: {
				userId: 'member-1',
				role: 'member',
				email: null
			},
			orgName: 'Alpha Company'
		});

		const result = await updateOrganizationMemberAccess(
			{
				auth: ctx.auth,
				audit: ctx.audit,
				notifications: ctx.notifications,
				settings: port,
				sensitiveActionAuthorizer: ctx.sensitiveActionAuthorizer,
				disabledFeatures: ctx.disabledFeatures
			},
			{
				membershipId: '11111111-1111-4111-8111-111111111111',
				membershipRole: 'admin',
				actorEmail: 'actor@example.com'
			}
		);

		expect(result).toEqual({ accessSuccess: true });
		expect(port.membershipLookups).toEqual([{ orgId: 'org-1', membershipId: '11111111-1111-4111-8111-111111111111' }]);
		expect(port.updatedMemberships).toEqual([
			{
				organizationId: 'org-1',
				membershipId: '11111111-1111-4111-8111-111111111111',
				expectedRole: 'member',
				role: 'admin',
				memberPreset: 'editor',
				capabilityOverrides: {},
				accessScopeKind: 'organization',
				accessScopeGroupIds: []
			}
		]);
		expect(ctx.auditPort.events).toEqual([
			{
				action: 'member.access_changed',
				resourceType: 'organization',
				resourceId: '11111111-1111-4111-8111-111111111111',
				record: 'a member',
				details: { role: 'admin', preset: 'editor', scope: 'organization', groups: [], capabilities: {} },
				severity: 'warning'
			}
		]);
		expect(ctx.notificationPort.notifications).toEqual([
			{
				target: 'user',
				orgId: 'org-1',
				userId: 'member-1',
				notification: {
					type: 'member_role_changed',
					title: 'Role Updated',
					message: 'Your role in "Alpha Company" has been changed to admin.'
				}
			}
		]);
	});

	it('uses governance policy for non-admin updates and keeps the member-access notification path', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'actor-1',
				orgId: 'org-1'
			}
		});
		const port = createOrganizationSettingsMemberManagementPort({
			membership: {
				userId: 'member-1',
				role: 'member',
				email: null
			},
			orgName: 'Alpha Company'
		});
		const result = await updateOrganizationMemberAccess(
			{
				auth: ctx.auth,
				audit: ctx.audit,
				notifications: ctx.notifications,
				settings: port,
				disabledFeatures: ctx.disabledFeatures
			},
			{
				membershipId: '11111111-1111-4111-8111-111111111111',
				membershipRole: 'member',
				memberAccess: memberAccess({
					capabilityOverrides: { personnel: 'view' }
				}),
				actorEmail: 'actor@example.com'
			}
		);

		expect(result).toEqual({ accessSuccess: true });
		expect(port.updatedMemberships).toEqual([
			{
				organizationId: 'org-1',
				membershipId: '11111111-1111-4111-8111-111111111111',
				expectedRole: 'member',
				role: 'member',
				memberPreset: 'editor',
				capabilityOverrides: { personnel: 'view' },
				accessScopeKind: 'organization',
				accessScopeGroupIds: []
			}
		]);
		expect(ctx.notificationPort.notifications).toEqual([
			{
				target: 'user',
				orgId: 'org-1',
				userId: 'member-1',
				notification: {
					type: 'member_access_changed',
					title: 'Access Updated',
					message: 'Your access in "Alpha Company" has been updated.'
				}
			}
		]);
		expect(ctx.auditPort.events).toEqual([
			{
				action: 'member.access_changed',
				resourceType: 'organization',
				resourceId: '11111111-1111-4111-8111-111111111111',
				record: 'a member',
				details: {
					role: 'member',
					preset: 'editor',
					scope: 'organization',
					groups: [],
					capabilities: { personnel: 'view' }
				},
				severity: 'warning'
			}
		]);
	});

	it('persists target member access presets with explicit lane overrides and multi-group scope', async () => {
		const ctx = createTestContext({
			auth: {
				userId: 'actor-1',
				orgId: 'org-1',
				role: 'admin'
			}
		});
		const port = createOrganizationSettingsMemberManagementPort({
			membership: {
				userId: 'member-1',
				role: 'member',
				email: 'member@example.com'
			},
			organizationGroupNames: {
				'22222222-2222-4222-8222-222222222222': 'Alpha Company',
				'33333333-3333-4333-8333-333333333333': 'Bravo Company'
			}
		});

		const result = await updateOrganizationMemberAccess(
			{
				auth: ctx.auth,
				audit: ctx.audit,
				notifications: ctx.notifications,
				settings: port,
				disabledFeatures: ctx.disabledFeatures
			},
			{
				membershipId: '11111111-1111-4111-8111-111111111111',
				membershipRole: 'member',
				memberAccess: memberAccess({
					memberPreset: 'operator',
					capabilityOverrides: {
						calendar: 'configure',
						ratingScheme: 'none'
					},
					scopeSet: {
						kind: 'groups',
						groupIds: ['22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333']
					}
				}),
				actorEmail: 'actor@example.com'
			}
		);

		expect(result).toEqual({ accessSuccess: true });
		expect(port.updatedMemberships).toEqual([
			{
				organizationId: 'org-1',
				membershipId: '11111111-1111-4111-8111-111111111111',
				expectedRole: 'member',
				role: 'member',
				memberPreset: 'operator',
				capabilityOverrides: {
					calendar: 'configure',
					ratingScheme: 'none'
				},
				accessScopeKind: 'groups',
				accessScopeGroupIds: ['22222222-2222-4222-8222-222222222222', '33333333-3333-4333-8333-333333333333']
			}
		]);
		expect(ctx.auditPort.events).toMatchObject([
			{
				action: 'member.access_changed',
				record: 'm***@example.com',
				details: {
					role: 'member',
					preset: 'operator',
					scope: 'groups',
					groups: ['Alpha Company', 'Bravo Company'],
					capabilities: { calendar: 'configure', ratingScheme: 'none' }
				}
			}
		]);
	});
});

function ordinaryMutationScenario(options: {
	action: 'update' | 'remove' | 'leave';
	actorRole?: 'owner' | 'admin' | 'member';
	initialRole?: unknown;
	lateRole?: 'owner' | 'admin' | 'member';
	foreign?: boolean;
	wrongAcknowledgement?: boolean;
	stored?: { member_preset: string; capability_overrides: Record<string, string> };
	disabledFeatures?: FeatureKey[];
}) {
	const membershipId = '11111111-1111-4111-8111-111111111111';
	const actorUserId = 'ordinary-actor';
	const ctx = createTestContext({
		auth: { userId: actorUserId, orgId: 'org-a', role: options.actorRole ?? 'owner' },
		disabledFeatures: options.disabledFeatures
	});
	const rows: Array<Record<string, unknown>> = [
		{
			id: membershipId,
			organization_id: options.foreign ? 'org-b' : 'org-a',
			user_id: options.action === 'leave' ? actorUserId : 'target-user',
			email: 'target@example.test',
			role: 'initialRole' in options ? options.initialRole : 'member',
			member_preset: 'viewer',
			capability_overrides: {},
			...options.stored,
			access_scope_kind: 'organization',
			access_scope_group_ids: []
		},
		{
			id: '22222222-2222-4222-8222-222222222222',
			organization_id: 'org-b',
			user_id: 'neighbor',
			email: 'neighbor@example.test',
			role: 'owner',
			member_preset: 'editor',
			capability_overrides: {},
			access_scope_kind: 'organization',
			access_scope_group_ids: []
		}
	];
	let mutations = 0;
	const client = createClient('http://localhost:9', 'synthetic-companion-key', {
		auth: { persistSession: false, autoRefreshToken: false },
		global: {
			fetch: async (input, init) => {
				const request = new Request(input, init);
				const url = new URL(request.url);
				if (url.pathname === '/rest/v1/organizations') return Response.json({ name: 'Ordinary A' });
				expect(url.pathname).toBe('/rest/v1/organization_memberships');
				if (request.method !== 'GET') {
					mutations++;
					if (options.lateRole)
						Object.assign(rows[0], {
							role: options.lateRole,
							member_preset: options.lateRole === 'member' ? 'operator' : 'editor',
							capability_overrides: {},
							access_scope_kind: 'organization',
							access_scope_group_ids: []
						});
				}
				const selected = rows.filter((row) =>
					['id', 'organization_id', 'role'].every((field) => {
						const filter = url.searchParams.get(field);
						if (filter === null) return true;
						if (!filter.startsWith('eq.')) throw new Error('Fixture supports documented equality filters only');
						return row[field] === filter.slice(3);
					})
				);
				if (request.method === 'GET')
					return selected.length === 1
						? Response.json(selected[0])
						: Response.json({ code: 'PGRST116', message: 'No matching membership' }, { status: 406 });
				if (request.method === 'PATCH') {
					const changes = await request.json();
					for (const row of selected) Object.assign(row, changes);
				} else if (request.method === 'DELETE') for (const row of selected) rows.splice(rows.indexOf(row), 1);
				else throw new Error('Unexpected membership method');
				return Response.json(
					options.wrongAcknowledgement
						? [{ id: '22222222-2222-4222-8222-222222222222' }]
						: selected.map((row) => ({ id: row.id }))
				);
			}
		}
	});
	const settings = createSupabaseOrgSettingsMemberManagementPort(
		{ supabase: client },
		{ getAdminClient: () => client }
	);
	const ports = {
		auth: ctx.auth,
		audit: ctx.audit,
		notifications: ctx.notifications,
		settings,
		sensitiveActionAuthorizer: ctx.sensitiveActionAuthorizer,
		disabledFeatures: ctx.disabledFeatures
	};
	const run = (
		membershipRole: 'member' | 'admin' = 'member',
		access: TargetMemberAccessCommand = memberAccess({ memberPreset: 'operator' })
	) =>
		options.action === 'update'
			? updateOrganizationMemberAccess(ports, { membershipId, membershipRole, memberAccess: access })
			: options.action === 'remove'
				? removeOrganizationMember(ports, { membershipId })
				: leaveOrganization(ports, { membershipId, confirmation: 'YES' });
	return { ctx, rows, run, mutations: () => mutations };
}

describe('ordinary membership mutation safety', () => {
	it('blocks removal of an existing owner before any provider mutation or success effect', async () => {
		const { ctx, rows, run, mutations } = ordinaryMutationScenario({ action: 'remove', initialRole: 'owner' });
		const before = structuredClone(rows);
		await expect(run()).rejects.toMatchObject({ status: 400, message: expect.any(String) });
		expect(mutations()).toBe(0);
		expect(rows).toEqual(before);
		expect(ctx.auditPort.events).toEqual([]);
		expect(ctx.notificationPort.notifications).toEqual([]);
		expect(ctx.sensitiveActionAuthorizer.requests).toEqual([]);
	});
	it.each([
		{ action: 'update', actorRole: 'admin', initialRole: 'member', lateRole: 'owner', wantedRole: 'member' },
		{ action: 'update', actorRole: 'admin', initialRole: 'member', lateRole: 'admin', wantedRole: 'member' },
		{ action: 'update', actorRole: 'owner', initialRole: 'admin', lateRole: 'member', wantedRole: 'admin' },
		{ action: 'remove', actorRole: 'owner', initialRole: 'member', lateRole: 'owner', wantedRole: 'member' },
		{ action: 'remove', actorRole: 'admin', initialRole: 'member', lateRole: 'admin', wantedRole: 'member' },
		{ action: 'leave', actorRole: 'member', initialRole: 'member', lateRole: 'owner', wantedRole: 'member' },
		{ action: 'leave', actorRole: 'admin', initialRole: 'admin', lateRole: 'owner', wantedRole: 'member' }
	] as const)('refuses $action after $initialRole becomes $lateRole', async (options) => {
		const { ctx, rows, run, mutations } = ordinaryMutationScenario(options);
		const expected = structuredClone(rows);
		Object.assign(expected[0], {
			role: options.lateRole,
			member_preset: options.lateRole === 'member' ? 'operator' : 'editor',
			capability_overrides: {},
			access_scope_kind: 'organization',
			access_scope_group_ids: []
		});
		await expect(run(options.wantedRole)).rejects.toMatchObject({ status: 500 });
		expect(mutations()).toBe(1);
		expect(rows).toEqual(expected);
		expect(ctx.auditPort.events).toEqual([]);
		expect(ctx.notificationPort.notifications).toEqual([]);
		if (options.actorRole === 'admin') expect(ctx.sensitiveActionAuthorizer.requests).toEqual([]);
	});
	it.each([
		{ action: 'update', actorRole: 'admin', initialRole: 'member' },
		{ action: 'update', actorRole: 'owner', initialRole: 'admin' },
		{ action: 'remove', actorRole: 'admin', initialRole: 'member' },
		{ action: 'remove', actorRole: 'owner', initialRole: 'admin' },
		{ action: 'leave', actorRole: 'member', initialRole: 'member' },
		{ action: 'leave', actorRole: 'admin', initialRole: 'admin' }
	] as const)('preserves allowed $actorRole $action of a current $initialRole', async (options) => {
		const { ctx, rows, run, mutations } = ordinaryMutationScenario(options);
		const neighbor = structuredClone(rows[1]);
		await expect(run()).resolves.toEqual(options.action === 'update' ? { accessSuccess: true } : { success: true });
		expect(mutations()).toBe(1);
		expect(rows.find((row) => row.id === neighbor.id)).toEqual(neighbor);
		if (options.action === 'update') expect(rows[0]).toMatchObject({ role: 'member', member_preset: 'operator' });
		else expect(rows).toEqual([neighbor]);
		expect(ctx.auditPort.events).toContainEqual(
			expect.objectContaining({
				action:
					options.action === 'update'
						? 'member.access_changed'
						: options.action === 'remove'
							? 'member.removed'
							: 'member.left'
			})
		);
		expect(ctx.notificationPort.notifications.length).toBeGreaterThan(0);
	});
	it.each(['update', 'remove', 'leave'] as const)(
		'refuses %s with a malformed or unknown looked-up role',
		async (action) => {
			for (const initialRole of [null, 'unknown', 7]) {
				const { ctx, rows, run, mutations } = ordinaryMutationScenario({ action, initialRole });
				const before = structuredClone(rows);
				await expect(run()).rejects.toMatchObject({ status: 500, message: 'Membership role could not be verified' });
				expect(mutations()).toBe(0);
				expect(rows).toEqual(before);
				expect(ctx.auditPort.events).toEqual([]);
				expect(ctx.notificationPort.notifications).toEqual([]);
				expect(ctx.sensitiveActionAuthorizer.requests).toEqual([]);
			}
		}
	);
	it.each(['update', 'remove', 'leave'] as const)('refuses a foreign membership %s before writing', async (action) => {
		const { ctx, rows, run, mutations } = ordinaryMutationScenario({ action, foreign: true });
		const before = structuredClone(rows);
		await expect(run()).rejects.toMatchObject({ status: action === 'leave' ? 403 : 404 });
		expect(mutations()).toBe(0);
		expect(rows).toEqual(before);
		expect(ctx.notificationPort.notifications).toEqual([]);
		expect(ctx.auditPort.events).not.toContainEqual(
			expect.objectContaining({ action: expect.stringMatching(/^member\.(access_changed|removed|left)$/) })
		);
	});
	it.each(['update', 'remove', 'leave'] as const)(
		'does not report successful %s after a wrong selected-ID acknowledgement',
		async (action) => {
			const { ctx, run } = ordinaryMutationScenario({ action, wrongAcknowledgement: true });
			await expect(run()).rejects.toMatchObject({ status: 500 });
			expect(ctx.auditPort.events).toEqual([]);
			expect(ctx.notificationPort.notifications).toEqual([]);
		}
	);
});

describe('access saves while a feature is off', () => {
	const offTraining = { action: 'update' as const, disabledFeatures: ['training'] satisfies FeatureKey[] };

	it('keeps the stored Training level when the sheet posts an older one beside another area change', async () => {
		const { rows, run } = ordinaryMutationScenario({
			...offTraining,
			stored: { member_preset: 'viewer', capability_overrides: { training: 'configure' } }
		});
		await run(
			'member',
			memberAccess({ memberPreset: 'viewer', capabilityOverrides: { training: 'view', personnel: 'operate' } })
		);
		expect(rows[0]).toMatchObject({
			role: 'member',
			member_preset: 'viewer',
			capability_overrides: { training: 'configure', personnel: 'operate' }
		});
	});

	it('saves the posted Training level once the feature is back on', async () => {
		const { rows, run } = ordinaryMutationScenario({ action: 'update' });
		await run('member', memberAccess({ memberPreset: 'operator' }));
		expect(rows[0].member_preset).toBe('operator');
		expect(rows[0].capability_overrides).toEqual({});
	});
});

describe('setOrganizationMemberName', () => {
	const MEMBERSHIP_ID = '11111111-1111-4111-8111-111111111111';
	const RANKS = ['SGT', 'SFC', 'CIV'];

	function scenario(
		role: 'owner' | 'admin' | 'member',
		options: Parameters<typeof createOrganizationSettingsMemberManagementPort>[0] = {}
	) {
		const ctx = createTestContext({ auth: { userId: 'actor-1', orgId: 'org-1', role } });
		const port = createOrganizationSettingsMemberManagementPort({
			membership: { userId: 'member-1', role: 'member', email: 'jane.doe@example.com' },
			...options
		});
		const run = (input: Partial<Parameters<typeof setOrganizationMemberName>[1]> = {}) =>
			setOrganizationMemberName(
				{ auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications, settings: port },
				{
					membershipId: MEMBERSHIP_ID,
					rank: 'SGT',
					firstName: ' Jane ',
					lastName: 'Doe',
					allowedRanks: RANKS,
					...input
				}
			);
		return { ctx, port, run };
	}

	it.each(['owner', 'admin'] as const)('lets an %s name a member and audits what changed', async (role) => {
		const { ctx, port, run } = scenario(role, {
			setMemberNameResult: ({ userId, rank, firstName, lastName }) => ({
				status: 'saved',
				userId,
				previous: { rank: 'SPC', firstName: 'Jan', lastName: 'Doe' },
				saved: { rank, firstName, lastName }
			})
		});

		expect(await run()).toEqual({ nameSuccess: true, nameMembershipId: MEMBERSHIP_ID });

		expect(port.membershipLookups).toEqual([{ orgId: 'org-1', membershipId: MEMBERSHIP_ID }]);
		expect(port.namedMembers).toEqual([
			{ organizationId: 'org-1', userId: 'member-1', rank: 'SGT', firstName: 'Jane', lastName: 'Doe' }
		]);
		expect(ctx.auditPort.events).toEqual([
			{
				action: 'member.name_changed',
				resourceType: 'organization',
				resourceId: MEMBERSHIP_ID,
				record: 'j***@example.com',
				details: {
					before: { rank: 'SPC', firstName: 'Jan', lastName: 'Doe' },
					after: { rank: 'SGT', firstName: 'Jane', lastName: 'Doe' }
				}
			}
		]);
	});

	it('turns an ordinary member away before reading or writing anything', async () => {
		const { ctx, port, run } = scenario('member');

		await expect(run()).rejects.toMatchObject({ status: 403 });

		expect(port.membershipLookups).toEqual([]);
		expect(port.namedMembers).toEqual([]);
		expect(ctx.auditPort.events.map((event) => event.action)).toEqual(['policy.denied']);
	});

	it.each([
		['a rank outside the list', { rank: 'GEN' }],
		['a missing rank', { rank: '' }],
		['a missing first name', { firstName: '  ' }],
		['a missing last name', { lastName: undefined }]
	])('rejects %s without writing', async (_label, input) => {
		const { ctx, port, run } = scenario('admin');

		await expect(run(input)).rejects.toMatchObject({ status: 400 });

		expect(port.namedMembers).toEqual([]);
		expect(ctx.auditPort.events).toEqual([]);
	});

	it('rejects a membership id that is not a UUID and a membership that is not in this unit', async () => {
		const bad = scenario('admin');
		await expect(bad.run({ membershipId: 'not-a-uuid' })).rejects.toMatchObject({ status: 400 });
		expect(bad.port.membershipLookups).toEqual([]);

		const missing = scenario('admin', { membership: null });
		await expect(missing.run()).rejects.toMatchObject({ status: 404 });
		expect(missing.port.namedMembers).toEqual([]);
	});

	it.each([
		['denied', 403],
		['not_found', 404],
		['invalid', 400],
		['error', 500]
	] as const)('reports a %s write as a %i and records no change', async (reason, status) => {
		const { ctx, run } = scenario('admin', { setMemberNameResult: () => ({ status: 'failed', reason }) });

		await expect(run()).rejects.toMatchObject({ status });

		expect(ctx.auditPort.events).toEqual([]);
	});

	it('does not report a save the database did not confirm', async () => {
		const { ctx, run } = scenario('admin', {
			setMemberNameResult: ({ userId }) => ({
				status: 'saved',
				userId,
				previous: { rank: null, firstName: null, lastName: null },
				saved: { rank: 'SGT', firstName: 'Someone', lastName: 'Else' }
			})
		});

		await expect(run()).rejects.toMatchObject({ status: 500 });

		expect(ctx.auditPort.events).toEqual([]);
	});
});
