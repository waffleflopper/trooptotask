import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
	AccessRequestAuthEmailOutbox,
	AccessRequestSetupLink,
	PlatformAccessRequestAdminRow
} from './accessRequestAdministration.server';
import {
	allowedDecision,
	createCreatedSetupResult,
	makeDeps,
	makeSetupRecord,
	makeStore,
	now
} from './accessRequestAdministration.test-support.server';
import { createSupabaseSensitiveActionAuthorizer } from '$features/identity/index.server';

function makeSetupLink(overrides: Partial<AccessRequestSetupLink> = {}): AccessRequestSetupLink {
	return {
		id: 'link-1',
		created_at: '2026-05-18T13:00:00.000Z',
		expires_at: '2099-06-01T12:00:00.000Z',
		claimed_at: null,
		failed_at: null,
		failure_reason: null,
		used_at: null,
		revoked_at: null,
		revocation_reason: null,
		...overrides
	};
}

function makeOutbox(overrides: Partial<AccessRequestAuthEmailOutbox> = {}): AccessRequestAuthEmailOutbox {
	return {
		id: 'outbox-1',
		setup_link_id: 'link-1',
		status: 'sent',
		attempt_count: 1,
		last_error: null,
		created_at: '2026-05-18T13:01:00.000Z',
		updated_at: '2026-05-18T13:01:00.000Z',
		sent_at: '2026-05-18T13:01:00.000Z',
		...overrides
	};
}

function makeAccessRequestRow(overrides: Partial<PlatformAccessRequestAdminRow> = {}): PlatformAccessRequestAdminRow {
	return {
		id: 'request-1',
		name: 'Test Soldier',
		email: 'soldier@example.mil',
		reason: 'Needs access',
		heard_about: 'other',
		heard_about_details: null,
		status: 'approved',
		approval_basis: 'platform_review',
		created_at: '2026-05-18T12:00:00.000Z',
		reviewed_at: '2026-05-18T13:00:00.000Z',
		reviewed_by: 'platform-admin-1',
		setup_completed_at: null,
		setup_grant_live: true,
		account_setup_links: null,
		auth_email_outbox: null,
		invitation_origins: [],
		...overrides
	};
}

describe('Platform Access Request Administration', () => {
	it.each(['approve', 'resendSetup', 'reject', 'rescind'] as const)(
		'requires a valid suspension result before %s and permits a safe retry',
		async (action) => {
			const rpc = vi.fn().mockRejectedValue(new Error('private provider failure'));
			const { admin, deps } = makeDeps({
				sensitiveActionAuthorizer: createSupabaseSensitiveActionAuthorizer({
					authenticatedUserId: 'admin-1',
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
						user: { id: 'admin-1', last_sign_in_at: '2026-05-22T11:59:00Z' }
					} as never,
					now: () => now
				})
			});
			const execute = () =>
				admin[action]({ accessRequestId: 'request-1', actorUserId: 'admin-1', publicOrigin: 'http://localhost' });
			await expect(execute()).resolves.toMatchObject({
				status: 'authorization_denied',
				failure: { reason: 'denied.suspensionStatusUnavailable', requiresStepUp: false, stepUpPath: null }
			});
			expect(deps.store.markPendingRequestApproved).not.toHaveBeenCalled();
			expect(deps.store.rejectPendingAccessRequestAndBlockLinkedInvitations).not.toHaveBeenCalled();
			expect(deps.store.rescindApprovedAccessRequestAndBlockLinkedInvitations).not.toHaveBeenCalled();
			expect(deps.checkSetupRateLimit).not.toHaveBeenCalled();
			expect(deps.setupLinks.createForAccessRequest).not.toHaveBeenCalled();
			expect(deps.setupDelivery.send).not.toHaveBeenCalled();
			expect(deps.notifyGovernors.notifyInvitationBlocked).not.toHaveBeenCalled();
			expect(deps.audit).toHaveBeenCalledWith(
				expect.objectContaining({
					details: expect.objectContaining({
						sensitiveAction: expect.objectContaining({ reason: 'denied.suspensionStatusUnavailable' })
					}),
					severity: 'warning'
				})
			);

			rpc.mockResolvedValue({ data: false, error: null });
			const withdrawn = { reject: 'rejected', rescind: 'rescinded' } as const;
			await expect(execute()).resolves.toMatchObject({
				status: action === 'reject' || action === 'rescind' ? withdrawn[action] : 'sent'
			});
			if (action === 'reject') {
				expect(deps.store.rejectPendingAccessRequestAndBlockLinkedInvitations).toHaveBeenCalledOnce();
			} else if (action === 'rescind') {
				expect(deps.store.rescindApprovedAccessRequestAndBlockLinkedInvitations).toHaveBeenCalledOnce();
			} else {
				expect(deps.setupLinks.createForAccessRequest).toHaveBeenCalledOnce();
				expect(deps.setupDelivery.send).toHaveBeenCalledOnce();
			}
		}
	);

	beforeEach(() => {
		vi.unstubAllEnvs();
	});

	it('summarizes setup support states without leaking setup-token material', async () => {
		const rows = [
			makeAccessRequestRow({ id: 'not-sent' }),
			makeAccessRequestRow({
				id: 'delivery-pending',
				account_setup_links: [makeSetupLink({ id: 'link-delivery-pending' })],
				auth_email_outbox: [
					makeOutbox({ id: 'outbox-delivery-pending', setup_link_id: 'link-delivery-pending', status: 'pending' })
				]
			}),
			makeAccessRequestRow({
				id: 'delivery-failed',
				account_setup_links: [makeSetupLink({ id: 'link-delivery-failed' })],
				auth_email_outbox: [
					makeOutbox({
						id: 'outbox-delivery-failed',
						setup_link_id: 'link-delivery-failed',
						status: 'failed',
						last_error:
							'mail provider failed https://app.example.test/auth/setup-account?token=secret-token token=secret-token 0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
						sent_at: null
					})
				]
			}),
			makeAccessRequestRow({
				id: 'pending',
				account_setup_links: [makeSetupLink({ id: 'link-pending' })],
				auth_email_outbox: [makeOutbox({ setup_link_id: 'link-pending' })]
			}),
			makeAccessRequestRow({
				id: 'expired',
				account_setup_links: [makeSetupLink({ id: 'link-expired', expires_at: '2020-06-01T12:00:00.000Z' })],
				auth_email_outbox: [makeOutbox({ setup_link_id: 'link-expired' })]
			}),
			makeAccessRequestRow({
				id: 'replaced',
				account_setup_links: [
					makeSetupLink({
						id: 'link-replaced',
						revoked_at: '2026-05-19T12:00:00.000Z',
						revocation_reason: 'replaced'
					})
				],
				auth_email_outbox: [makeOutbox({ setup_link_id: 'link-replaced' })]
			}),
			makeAccessRequestRow({
				id: 'manual-revoked',
				account_setup_links: [
					makeSetupLink({
						id: 'link-manual-revoked',
						revoked_at: '2026-05-19T12:00:00.000Z',
						revocation_reason: 'manual'
					})
				],
				auth_email_outbox: [makeOutbox({ setup_link_id: 'link-manual-revoked' })]
			}),
			makeAccessRequestRow({
				id: 'cleanup-revoked',
				account_setup_links: [
					makeSetupLink({
						id: 'link-cleanup-revoked',
						revoked_at: '2026-05-19T12:00:00.000Z',
						revocation_reason: 'cleanup'
					})
				],
				auth_email_outbox: [makeOutbox({ setup_link_id: 'link-cleanup-revoked' })]
			}),
			makeAccessRequestRow({
				id: 'claimed',
				account_setup_links: [makeSetupLink({ id: 'link-claimed', claimed_at: '2026-05-19T12:00:00.000Z' })],
				auth_email_outbox: [makeOutbox({ setup_link_id: 'link-claimed' })]
			}),
			makeAccessRequestRow({
				id: 'failed',
				account_setup_links: [
					makeSetupLink({
						id: 'link-failed',
						claimed_at: '2026-05-19T12:00:00.000Z',
						failed_at: '2026-05-19T12:05:00.000Z',
						failure_reason: 'account-create-failed'
					})
				],
				auth_email_outbox: [makeOutbox({ setup_link_id: 'link-failed' })]
			}),
			makeAccessRequestRow({
				id: 'completed',
				setup_completed_at: '2026-05-20T12:00:00.000Z',
				account_setup_links: [makeSetupLink({ id: 'link-completed', used_at: '2026-05-20T12:00:00.000Z' })],
				auth_email_outbox: [makeOutbox({ setup_link_id: 'link-completed' })]
			})
		];
		const isolatedRows = rows.map((row) => ({ ...row, email: `${row.id}@example.mil` }));
		const { admin } = makeDeps({ store: makeStore({ listAccessRequests: vi.fn().mockResolvedValue(isolatedRows) }) });

		const result = await admin.list({ now });
		const reviewedById = Object.fromEntries(result.reviewed.map((request) => [request.id, request]));

		expect(Object.fromEntries(Object.entries(reviewedById).map(([id, request]) => [id, request.setup_state]))).toEqual({
			'not-sent': 'not_sent',
			'delivery-pending': 'delivery_pending',
			'delivery-failed': 'delivery_failed',
			pending: 'pending',
			expired: 'expired',
			replaced: 'replaced',
			'manual-revoked': 'replaced',
			'cleanup-revoked': 'replaced',
			claimed: 'claimed',
			failed: 'failed',
			completed: 'completed'
		});
		expect(reviewedById['manual-revoked']).toMatchObject({
			setup_state_label: 'Revoked manually',
			setup_link_revocation_reason: 'manual'
		});
		expect(reviewedById['cleanup-revoked']).toMatchObject({
			setup_state_label: 'Revoked by cleanup',
			setup_link_revocation_reason: 'cleanup'
		});
		expect(JSON.stringify(result)).not.toContain('token=secret-token');
		expect(JSON.stringify(result)).not.toContain('secret-token');
		expect(JSON.stringify(result)).not.toContain('/auth/setup-account');
		expect(reviewedById['delivery-failed'].setup_delivery_last_error).toBe(
			'mail provider failed [redacted setup url] token=[redacted] [redacted hash]'
		);
	});

	it('does not issue a credential when approval loses a review race or is replayed', async () => {
		const { admin, deps } = makeDeps();
		vi.mocked(deps.store.markPendingRequestApproved).mockResolvedValueOnce('not_found');
		const input = { accessRequestId: 'request-1', actorUserId: 'admin-1', publicOrigin: 'http://localhost:4173' };
		expect(await admin.approve(input)).toEqual({ status: 'already_reviewed' });
		vi.mocked(deps.store.getPendingAccessRequestForApproval).mockResolvedValueOnce(null);
		expect(await admin.approve(input)).toEqual({ status: 'already_reviewed' });
		expect(deps.setupLinks.createForAccessRequest).not.toHaveBeenCalled();
		expect(deps.setupDelivery.send).not.toHaveBeenCalled();
		expect(deps.audit).not.toHaveBeenCalled();
	});

	it.each(['lookup', 'approval', 'issuance'] as const)(
		'reports %s failure without delivering an unissued credential',
		async (stage) => {
			const { admin, deps } = makeDeps();
			const error = new Error('synthetic provider unavailable');
			if (stage === 'lookup') vi.mocked(deps.store.getPendingAccessRequestForApproval).mockRejectedValueOnce(error);
			if (stage === 'approval') vi.mocked(deps.store.markPendingRequestApproved).mockRejectedValueOnce(error);
			if (stage === 'issuance') vi.mocked(deps.setupLinks.createForAccessRequest).mockRejectedValueOnce(error);
			const log = vi.spyOn(console, 'error').mockImplementation(() => {});
			try {
				expect(
					await admin.approve({
						accessRequestId: 'request-1',
						actorUserId: 'admin-1',
						publicOrigin: 'http://localhost:4173'
					})
				).toEqual({ status: 'failed' });
				expect(deps.setupDelivery.send).not.toHaveBeenCalled();
				if (stage !== 'issuance') expect(deps.setupLinks.createForAccessRequest).not.toHaveBeenCalled();
			} finally {
				log.mockRestore();
			}
		}
	);

	it('keeps approval recoverable after a thrown delivery failure and retries through resend', async () => {
		const { admin, deps } = makeDeps();
		deps.setupDelivery.send = vi
			.fn()
			.mockRejectedValueOnce(new Error('delivery failed https://example.test/auth/setup-account?token=secret-token'))
			.mockResolvedValueOnce({ status: 'sent', outbox: { id: 'retry-outbox' } });
		const input = { accessRequestId: 'request-1', actorUserId: 'admin-1', publicOrigin: 'http://localhost:4173' };
		expect(await admin.approve(input)).toEqual({ status: 'delivery_failed', setupDeliveryStatus: 'failed' });
		expect(await admin.resendSetup(input)).toEqual({ status: 'sent', setupDeliveryStatus: 'sent' });
		expect(deps.store.markPendingRequestApproved).toHaveBeenCalledOnce();
		expect(JSON.stringify(vi.mocked(deps.audit).mock.calls)).not.toContain('secret-token');
	});

	it('approves a pending Access Request and delivers an app-owned Account Setup Link without leaking the raw token', async () => {
		const revokedLink = makeSetupRecord({ id: 'link-previous' });
		const { admin, deps } = makeDeps({
			setupLinks: {
				createForAccessRequest: vi.fn().mockResolvedValue(
					createCreatedSetupResult({
						link: makeSetupRecord({ id: 'link-2' }),
						revokedLinkIds: [revokedLink.id]
					})
				)
			}
		});

		const result = await admin.approve({
			accessRequestId: 'request-1',
			actorUserId: 'admin-1',
			publicOrigin: 'http://localhost'
		});

		expect(result).toEqual({ status: 'sent', setupDeliveryStatus: 'sent' });
		expect(deps.store.markPendingRequestApproved).toHaveBeenCalledWith({
			accessRequestId: 'request-1',
			reviewerId: 'admin-1',
			reviewedAt: now
		});
		expect(deps.setupLinks.createForAccessRequest).toHaveBeenCalledWith('request-1');
		expect(deps.setupDelivery.send).toHaveBeenCalledWith({
			accessRequestId: 'request-1',
			setupLinkId: 'link-2',
			email: 'Soldier@Example.mil',
			setupUrl: 'http://localhost/auth/setup-account?token=raw-token',
			expiresAt: new Date('2026-06-01T12:00:00.000Z')
		});
		expect((deps.audit as ReturnType<typeof vi.fn>).mock.calls.map(([event]) => event.action)).toEqual([
			'access_request.approved',
			'account_setup.link_revoked',
			'access_request.account_setup_link_sent'
		]);
		const auditPayload = JSON.stringify((deps.audit as ReturnType<typeof vi.fn>).mock.calls);
		expect(auditPayload).toContain('"rateLimit"');
		expect(auditPayload).toContain('"sensitiveAction"');
		expect(auditPayload).not.toContain('raw-token');
		expect(auditPayload).not.toContain('/auth/setup-account');
	});

	it('requires sensitive-action authorization before approval mutation or setup creation', async () => {
		const { admin, deps } = makeDeps({
			sensitiveActionAuthorizer: {
				authorize: vi.fn().mockResolvedValue({
					...allowedDecision(),
					allowed: false,
					reason: 'denied.staleSession',
					nextAssuranceLevel: 'aal2',
					requiresStepUp: true
				})
			}
		});

		const result = await admin.approve({
			accessRequestId: 'request-1',
			actorUserId: 'admin-1',
			publicOrigin: 'http://localhost'
		});

		expect(result).toMatchObject({
			status: 'authorization_denied',
			failure: {
				reason: 'denied.staleSession',
				requiresStepUp: true,
				stepUpPath: '/auth/mfa-verify'
			}
		});
		expect(deps.store.markPendingRequestApproved).not.toHaveBeenCalled();
		expect(deps.checkSetupRateLimit).not.toHaveBeenCalled();
		expect(deps.setupLinks.createForAccessRequest).not.toHaveBeenCalled();
		expect(deps.setupDelivery.send).not.toHaveBeenCalled();
	});

	it('rate-limits approval before mutation or setup creation', async () => {
		const { admin, deps } = makeDeps({
			checkSetupRateLimit: vi.fn().mockResolvedValue({
				limited: true,
				retryAfterMs: 120_000,
				action: 'approval',
				checks: []
			})
		});

		const result = await admin.approve({
			accessRequestId: 'request-1',
			actorUserId: 'admin-1',
			publicOrigin: 'http://localhost'
		});

		expect(result).toMatchObject({
			status: 'rate_limited',
			retryAfterSeconds: 120
		});
		expect(deps.store.markPendingRequestApproved).not.toHaveBeenCalled();
		expect(deps.setupLinks.createForAccessRequest).not.toHaveBeenCalled();
		expect(deps.setupDelivery.send).not.toHaveBeenCalled();
	});

	it('keeps approval complete when setup email delivery fails', async () => {
		const { admin, deps } = makeDeps({
			setupDelivery: {
				send: vi.fn().mockResolvedValue({
					status: 'failed',
					error: 'mail provider unavailable',
					outbox: { id: 'outbox-1', status: 'failed' }
				})
			}
		});

		const result = await admin.approve({
			accessRequestId: 'request-1',
			actorUserId: 'admin-1',
			publicOrigin: 'http://localhost'
		});

		expect(result).toEqual({ status: 'delivery_failed', setupDeliveryStatus: 'failed' });
		expect(deps.store.markPendingRequestApproved).toHaveBeenCalled();
		expect((deps.audit as ReturnType<typeof vi.fn>).mock.calls.map(([event]) => event.action)).toEqual([
			'access_request.approved',
			'access_request.account_setup_link_delivery_failed'
		]);
	});

	it('uses the public app origin for setup links created from the admin host', async () => {
		vi.stubEnv('APP_PUBLIC_ORIGIN', 'https://trooptotask.org');
		const { admin, deps } = makeDeps();

		await admin.approve({
			accessRequestId: 'request-1',
			actorUserId: 'admin-1',
			publicOrigin: 'https://admin.trooptotask.org'
		});

		expect(deps.setupDelivery.send).toHaveBeenCalledWith(
			expect.objectContaining({
				setupUrl: 'https://trooptotask.org/auth/setup-account?token=raw-token'
			})
		);
	});

	it('resends setup for an approved incomplete request by replacing older links and sending a fresh setup URL', async () => {
		const { admin, deps } = makeDeps({
			setupLinks: {
				createForAccessRequest: vi.fn().mockResolvedValue(
					createCreatedSetupResult({
						setupPath: '/auth/setup-account?token=fresh-token',
						link: makeSetupRecord({ id: 'link-2' }),
						revokedLinkIds: ['link-1']
					})
				)
			},
			sensitiveActionAuthorizer: {
				authorize: vi.fn().mockResolvedValue(allowedDecision('platform.accessRequest.resendSetup'))
			}
		});

		const result = await admin.resendSetup({
			accessRequestId: 'request-1',
			actorUserId: 'admin-1',
			publicOrigin: 'http://localhost'
		});

		expect(result).toEqual({ status: 'sent', setupDeliveryStatus: 'sent' });
		expect(deps.store.markPendingRequestApproved).not.toHaveBeenCalled();
		expect(deps.setupLinks.createForAccessRequest).toHaveBeenCalledWith('request-1');
		expect(deps.setupDelivery.send).toHaveBeenCalledWith(
			expect.objectContaining({
				setupLinkId: 'link-2',
				setupUrl: 'http://localhost/auth/setup-account?token=fresh-token'
			})
		);
		expect((deps.audit as ReturnType<typeof vi.fn>).mock.calls.map(([event]) => event.action)).toEqual([
			'account_setup.link_revoked',
			'access_request.account_setup_link_resent'
		]);
	});

	it('blocks setup resend for completed Access Requests', async () => {
		const { admin, deps } = makeDeps({
			store: makeStore({
				getApprovedAccessRequestForResend: vi.fn().mockResolvedValue({
					id: 'request-1',
					email: 'soldier@example.mil',
					status: 'approved',
					setup_completed_at: '2026-05-20T12:00:00.000Z'
				})
			})
		});

		const result = await admin.resendSetup({
			accessRequestId: 'request-1',
			actorUserId: 'admin-1',
			publicOrigin: 'http://localhost'
		});

		expect(result).toEqual({ status: 'setup_completed' });
		expect(deps.sensitiveActionAuthorizer.authorize).toHaveBeenCalledWith({
			action: 'platform.accessRequest.resendSetup',
			actorUserId: 'admin-1',
			target: { type: 'access_request', id: 'request-1' }
		});
		expect(deps.checkSetupRateLimit).not.toHaveBeenCalled();
		expect(deps.setupLinks.createForAccessRequest).not.toHaveBeenCalled();
		expect(deps.setupDelivery.send).not.toHaveBeenCalled();
	});

	it('rejects pending Access Requests, blocks linked Organization Invitations, and notifies governors best-effort', async () => {
		const { admin, deps } = makeDeps({
			store: makeStore({
				rejectPendingAccessRequestAndBlockLinkedInvitations: vi.fn().mockResolvedValue({
					status: 'rejected',
					blockedInvitations: [
						{
							id: 'invite-1',
							organizationId: 'org-1',
							email: 'invitee@example.com',
							blockedAt: '2026-05-22T12:00:00.000Z'
						}
					]
				})
			})
		});

		const result = await admin.reject({ accessRequestId: 'request-1', actorUserId: 'admin-1' });

		expect(result).toEqual({ status: 'rejected' });
		expect(deps.sensitiveActionAuthorizer.authorize).toHaveBeenCalledWith({
			action: 'platform.accessRequest.reject',
			actorUserId: 'admin-1',
			target: { type: 'access_request', id: 'request-1' }
		});
		expect(deps.store.rejectPendingAccessRequestAndBlockLinkedInvitations).toHaveBeenCalledWith({
			accessRequestId: 'request-1',
			actorUserId: 'admin-1'
		});
		expect(deps.notifyGovernors.notifyInvitationBlocked).toHaveBeenCalledWith({
			organizationId: 'org-1',
			adminUserId: 'admin-1',
			email: 'invitee@example.com',
			reason: 'rejected'
		});
		expect(deps.audit).toHaveBeenCalledWith(
			expect.objectContaining({
				action: 'access_request.rejected',
				details: { blockedInvitationCount: 1, rejectionReason: null }
			})
		);
	});

	it("records the operator's trimmed rejection reason in the audit, not the store command", async () => {
		const { admin, deps } = makeDeps({
			store: makeStore({
				rejectPendingAccessRequestAndBlockLinkedInvitations: vi
					.fn()
					.mockResolvedValue({ status: 'rejected', blockedInvitations: [] })
			})
		});

		await admin.reject({ accessRequestId: 'request-1', actorUserId: 'admin-1', reason: '  Not a unit account  ' });

		expect(deps.store.rejectPendingAccessRequestAndBlockLinkedInvitations).toHaveBeenCalledWith({
			accessRequestId: 'request-1',
			actorUserId: 'admin-1'
		});
		expect(deps.audit).toHaveBeenCalledWith(
			expect.objectContaining({
				action: 'access_request.rejected',
				details: { blockedInvitationCount: 0, rejectionReason: 'Not a unit account' }
			})
		);
	});

	it('does not log blocked invitation email when governor notification fails', async () => {
		const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
		const notificationError = new Error('notification unavailable');
		const { admin } = makeDeps({
			store: makeStore({
				rejectPendingAccessRequestAndBlockLinkedInvitations: vi.fn().mockResolvedValue({
					status: 'rejected',
					blockedInvitations: [
						{
							id: 'invite-1',
							organizationId: 'org-1',
							email: 'invitee@example.com',
							blockedAt: '2026-05-22T12:00:00.000Z'
						}
					]
				})
			}),
			notifyGovernors: {
				notifyInvitationBlocked: vi.fn().mockRejectedValue(notificationError)
			}
		});

		try {
			const result = await admin.reject({ accessRequestId: 'request-1', actorUserId: 'admin-1' });

			expect(result).toEqual({ status: 'rejected' });
			expect(consoleError).toHaveBeenCalledWith('[platform-access-request-administration]', {
				status: 'blocked-invitation-notification-failed',
				organizationId: 'org-1',
				invitationId: 'invite-1',
				error: expect.stringMatching(/^name=Error message=notification unavailable/)
			});
			expect(JSON.stringify(consoleError.mock.calls)).not.toContain('invitee@example.com');
		} finally {
			consoleError.mockRestore();
		}
	});

	it('requires sensitive-action authorization before rejecting or blocking linked invitations', async () => {
		const { admin, deps } = makeDeps({
			sensitiveActionAuthorizer: {
				authorize: vi.fn().mockResolvedValue({
					...allowedDecision('platform.accessRequest.reject'),
					allowed: false,
					reason: 'denied.staleSession',
					nextAssuranceLevel: 'aal2',
					requiresStepUp: true
				})
			}
		});

		const result = await admin.reject({ accessRequestId: 'request-1', actorUserId: 'admin-1' });

		expect(result).toMatchObject({
			status: 'authorization_denied',
			failure: {
				reason: 'denied.staleSession',
				requiresStepUp: true,
				stepUpPath: '/auth/mfa-verify'
			}
		});
		expect(deps.store.rejectPendingAccessRequestAndBlockLinkedInvitations).not.toHaveBeenCalled();
		expect(deps.notifyGovernors.notifyInvitationBlocked).not.toHaveBeenCalled();
		expect(deps.audit).toHaveBeenCalledWith(
			expect.objectContaining({
				action: 'access_request.rejection_authorization_denied',
				resourceId: 'request-1',
				severity: 'warning'
			})
		);
	});
});

it.each(['approve', 'reject', 'rescind'] as const)(
	'fails access request %s when its audit rejects',
	async (operation) => {
		const { admin } = makeDeps({
			audit: async () => {
				throw new Error('Audit unavailable');
			}
		});
		await expect(
			admin[operation]({ accessRequestId: 'request-1', actorUserId: 'admin-1', publicOrigin: 'http://localhost' })
		).resolves.toEqual({ status: 'failed' });
	}
);

it('reports that the setup email already went out when its required audit fails', async () => {
	const { admin, deps } = makeDeps({
		audit: async () => {
			throw new Error('Audit unavailable');
		}
	});
	await expect(
		admin.resendSetup({ accessRequestId: 'request-1', actorUserId: 'admin-1', publicOrigin: 'http://localhost' })
	).resolves.toEqual({ status: 'email_sent_audit_failed', setupDeliveryStatus: 'sent' });
	expect(deps.setupDelivery.send).toHaveBeenCalled();
});
