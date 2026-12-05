import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	ORGANIZATION_INVITATION_EMAIL_MAX_ATTEMPTS,
	retryOrganizationInvitationOutboxDelivery,
	sendOrganizationInvitationEmail,
	sendOrganizationInvitationOutboxDelivery
} from './invitationDelivery.server';
import {
	AUTH_WORKFLOW_NOW,
	createOrganizationInvitationEmailOutboxStore,
	organizationInvitationFixture
} from './authWorkflowFixtures.test-support';

describe('organization invitation delivery', () => {
	afterEach(() => {
		vi.unstubAllEnvs();
	});

	it('records sent delivery without storing the sign-in destination URL', async () => {
		const store = createOrganizationInvitationEmailOutboxStore();
		const sendEmail = vi.fn().mockResolvedValue(undefined);

		const result = await sendOrganizationInvitationOutboxDelivery(store, sendEmail, {
			organizationId: 'org-1',
			invitationId: 'invite-1',
			email: 'Invitee@Example.mil',
			organizationName: 'Alpha Company',
			invitedByEmail: 'admin@example.mil',
			inviteUrl: 'https://trooptotask.test/auth/login?next=%2Fdashboard',
			requiresAccountSetup: false,
			now: AUTH_WORKFLOW_NOW
		});

		expect(result.status).toBe('sent');
		expect(sendEmail).toHaveBeenCalledWith({
			email: 'invitee@example.mil',
			organizationName: 'Alpha Company',
			invitedByEmail: 'admin@example.mil',
			inviteUrl: 'https://trooptotask.test/auth/login?next=%2Fdashboard',
			requiresAccountSetup: false,
			requiresAccessRequest: undefined
		});
		expect(store.records).toEqual([
			expect.objectContaining({
				organizationId: 'org-1',
				invitationId: 'invite-1',
				recipient: 'invitee@example.mil',
				status: 'sent',
				attemptCount: 1
			})
		]);
		expect(JSON.stringify(store.records)).not.toContain('/auth/login');
	});

	it('rejects non-local HTTP invitation URLs before sending mail', async () => {
		vi.stubEnv('RESEND_API_KEY', 'resend-key');
		vi.stubEnv('RESEND_FROM_EMAIL', 'noreply@trooptotask.test');

		await expect(
			sendOrganizationInvitationEmail(
				{
					email: 'invitee@example.mil',
					organizationName: 'Alpha Company',
					invitedByEmail: null,
					inviteUrl: 'http://trooptotask.test/auth/login?next=%2Fdashboard',
					requiresAccountSetup: false
				},
				vi.fn()
			)
		).rejects.toThrow('Organization invitation email URL must use HTTPS outside local development');
	});

	it('retries a pending unexpired organization invitation delivery on the existing outbox row', async () => {
		vi.stubEnv('APP_PUBLIC_ORIGIN_ALLOWLIST', 'https://trooptotask.test');
		const store = createOrganizationInvitationEmailOutboxStore();
		const sendEmail = vi.fn().mockResolvedValue(undefined);
		await store.insertInvitationEmailDelivery({
			organizationId: 'org-1',
			invitationId: 'invite-1',
			recipient: 'Invitee@Example.mil',
			createdAt: AUTH_WORKFLOW_NOW
		});

		const result = await retryOrganizationInvitationOutboxDelivery(store, sendEmail, {
			outboxId: 'outbox-1',
			origin: 'https://trooptotask.test',
			invitation: organizationInvitationFixture({
				id: 'invite-1',
				organizationId: 'org-1',
				email: 'invitee@example.mil',
				status: 'pending',
				expiresAt: new Date('2026-06-01T12:00:00.000Z')
			}),
			organizationName: 'Alpha Company',
			invitedByEmail: 'admin@example.mil',
			now: AUTH_WORKFLOW_NOW
		});

		expect(result.status).toBe('sent');
		expect(store.records).toHaveLength(1);
		expect(store.records[0]).toMatchObject({ id: 'outbox-1', status: 'sent', attemptCount: 1, lastError: null });
		expect(sendEmail).toHaveBeenCalledWith({
			email: 'invitee@example.mil',
			organizationName: 'Alpha Company',
			invitedByEmail: 'admin@example.mil',
			inviteUrl: 'https://trooptotask.test/auth/login?next=%2Fdashboard',
			requiresAccountSetup: false,
			requiresAccessRequest: false
		});
	});

	it('lets a legacy recipient submit a pending Access Request from the retry email without minting credentials', async () => {
		vi.stubEnv('APP_PUBLIC_ORIGIN', 'https://trooptotask.test');
		vi.stubEnv('RESEND_API_KEY', 'synthetic-capture-only');
		vi.stubEnv('RESEND_FROM_EMAIL', 'noreply@example.test');
		const store = createOrganizationInvitationEmailOutboxStore();
		await store.insertInvitationEmailDelivery({
			organizationId: 'org-1',
			invitationId: 'invite-1',
			recipient: 'invitee@example.mil',
			createdAt: AUTH_WORKFLOW_NOW
		});
		const messages: { text: string; html: string }[] = [];
		const result = await retryOrganizationInvitationOutboxDelivery(
			store,
			async (input) => {
				await sendOrganizationInvitationEmail(input, async (_url, init) => {
					messages.push(JSON.parse(init.body as string));
					return { ok: true, status: 202, text: async () => '' };
				});
			},
			{
				outboxId: 'outbox-1',
				origin: 'https://trooptotask.test',
				invitation: organizationInvitationFixture({ requiresAccountSetup: false, recipientHasUserAccount: false }),
				organizationName: 'Alpha Company',
				invitedByEmail: null,
				now: AUTH_WORKFLOW_NOW
			}
		);
		expect(result.status).toBe('sent');
		const destination = new URL(messages[0].html.match(/href="([^"]+)"/)![1]);
		expect(destination.pathname).toBe('/auth/request-access');
		for (const body of [messages[0].text, messages[0].html]) {
			expect(body).toContain(destination.href);
			expect(body).toMatch(/request access/i);
			expect(body).toMatch(/approv/i);
			expect(body).not.toMatch(/a separate email carries your account setup link/i);
		}
	});

	it('keeps linked reviewed invitation retries on setup recovery until setup completes', async () => {
		vi.stubEnv('APP_PUBLIC_ORIGIN_ALLOWLIST', 'https://trooptotask.test');
		const store = createOrganizationInvitationEmailOutboxStore();
		const sendEmail = vi.fn().mockResolvedValue(undefined);
		await store.insertInvitationEmailDelivery({
			organizationId: 'org-1',
			invitationId: 'invite-1',
			recipient: 'invitee@example.mil',
			createdAt: AUTH_WORKFLOW_NOW
		});

		const result = await retryOrganizationInvitationOutboxDelivery(store, sendEmail, {
			outboxId: 'outbox-1',
			origin: 'https://trooptotask.test',
			invitation: organizationInvitationFixture({
				id: 'invite-1',
				organizationId: 'org-1',
				email: 'invitee@example.mil',
				status: 'pending',
				requiresAccountSetup: true,
				recipientHasUserAccount: true,
				expiresAt: new Date('2026-06-01T12:00:00.000Z')
			}),
			organizationName: 'Alpha Company',
			invitedByEmail: 'admin@example.mil',
			now: AUTH_WORKFLOW_NOW
		});

		expect(result.status).toBe('sent');
		expect(sendEmail).toHaveBeenCalledWith({
			email: 'invitee@example.mil',
			organizationName: 'Alpha Company',
			invitedByEmail: 'admin@example.mil',
			inviteUrl: 'https://trooptotask.test/auth/renew-invite?email=invitee%40example.mil',
			requiresAccountSetup: true,
			requiresAccessRequest: false
		});
	});

	it.each(['accepted', 'declined', 'revoked', 'blocked', 'expired'] as const)(
		'refuses to retry %s organization invitations',
		async (status) => {
			const store = createOrganizationInvitationEmailOutboxStore();
			await store.insertInvitationEmailDelivery({
				organizationId: 'org-1',
				invitationId: 'invite-1',
				recipient: 'invitee@example.mil',
				createdAt: AUTH_WORKFLOW_NOW
			});

			const result = await retryOrganizationInvitationOutboxDelivery(store, vi.fn(), {
				outboxId: 'outbox-1',
				origin: 'https://trooptotask.test',
				invitation: organizationInvitationFixture({ status }),
				organizationName: 'Alpha Company',
				invitedByEmail: null,
				now: AUTH_WORKFLOW_NOW
			});

			expect(result).toEqual({ status: 'not-retryable' });
			expect(store.records[0].attemptCount).toBe(0);
		}
	);

	it('refuses to retry pending organization invitations after expiration', async () => {
		const store = createOrganizationInvitationEmailOutboxStore();
		await store.insertInvitationEmailDelivery({
			organizationId: 'org-1',
			invitationId: 'invite-1',
			recipient: 'invitee@example.mil',
			createdAt: AUTH_WORKFLOW_NOW
		});

		const result = await retryOrganizationInvitationOutboxDelivery(store, vi.fn(), {
			outboxId: 'outbox-1',
			origin: 'https://trooptotask.test',
			invitation: organizationInvitationFixture({
				status: 'pending',
				expiresAt: new Date('2026-05-01T12:00:00.000Z')
			}),
			organizationName: 'Alpha Company',
			invitedByEmail: null,
			now: AUTH_WORKFLOW_NOW
		});

		expect(result).toEqual({ status: 'expired' });
		expect(store.records[0].attemptCount).toBe(0);
	});

	it('increments organization invitation retry attempts and redacts retry URL failures', async () => {
		vi.stubEnv('APP_PUBLIC_ORIGIN_ALLOWLIST', 'https://trooptotask.test');
		const store = createOrganizationInvitationEmailOutboxStore();
		await store.insertInvitationEmailDelivery({
			organizationId: 'org-1',
			invitationId: 'invite-1',
			recipient: 'invitee@example.mil',
			createdAt: AUTH_WORKFLOW_NOW
		});
		await store.markInvitationEmailDeliveryFailed('outbox-1', AUTH_WORKFLOW_NOW, 'first failure');
		const sendEmail = vi
			.fn()
			.mockRejectedValue(new Error('provider rejected https://trooptotask.test/auth/login?next=%2Fdashboard'));

		const result = await retryOrganizationInvitationOutboxDelivery(store, sendEmail, {
			outboxId: 'outbox-1',
			origin: 'https://trooptotask.test',
			invitation: organizationInvitationFixture(),
			organizationName: 'Alpha Company',
			invitedByEmail: null,
			now: AUTH_WORKFLOW_NOW
		});

		expect(result).toMatchObject({
			status: 'failed',
			error: 'provider rejected [redacted invitation url]'
		});
		expect(store.records[0]).toMatchObject({
			status: 'failed',
			attemptCount: 2,
			lastError: 'provider rejected [redacted invitation url]'
		});
	});

	it('redacts setup-recovery invitation URLs out of stored delivery failures', async () => {
		vi.stubEnv('APP_PUBLIC_ORIGIN_ALLOWLIST', 'https://trooptotask.test');
		const store = createOrganizationInvitationEmailOutboxStore();
		const sendEmail = vi
			.fn()
			.mockRejectedValue(
				new Error('provider rejected https://trooptotask.test/auth/renew-invite?email=invitee%40example.mil')
			);

		const result = await sendOrganizationInvitationOutboxDelivery(store, sendEmail, {
			organizationId: 'org-1',
			invitationId: 'invite-1',
			email: 'invitee@example.mil',
			organizationName: 'Alpha Company',
			invitedByEmail: null,
			inviteUrl: 'https://trooptotask.test/auth/renew-invite?email=invitee%40example.mil',
			requiresAccountSetup: true,
			now: AUTH_WORKFLOW_NOW
		});

		expect(result).toMatchObject({
			status: 'failed',
			error: 'provider rejected [redacted invitation url]'
		});
		expect(JSON.stringify(store.records)).not.toContain('/auth/renew-invite');
	});

	it('caps organization invitation retry attempts before sending another email', async () => {
		const store = createOrganizationInvitationEmailOutboxStore();
		await store.insertInvitationEmailDelivery({
			organizationId: 'org-1',
			invitationId: 'invite-1',
			recipient: 'invitee@example.mil',
			createdAt: AUTH_WORKFLOW_NOW
		});
		store.records[0].status = 'failed';
		store.records[0].attemptCount = ORGANIZATION_INVITATION_EMAIL_MAX_ATTEMPTS;
		const sendEmail = vi.fn();

		const result = await retryOrganizationInvitationOutboxDelivery(store, sendEmail, {
			outboxId: 'outbox-1',
			origin: 'https://trooptotask.test',
			invitation: organizationInvitationFixture(),
			organizationName: 'Alpha Company',
			invitedByEmail: null,
			now: AUTH_WORKFLOW_NOW
		});

		expect(result).toEqual({ status: 'max-attempts' });
		expect(sendEmail).not.toHaveBeenCalled();
		expect(store.records[0].attemptCount).toBe(ORGANIZATION_INVITATION_EMAIL_MAX_ATTEMPTS);
	});
});

describe('successful sends with failed persistence', () => {
	it.each(['initial', 'retry'] as const)('records %s delivery as non-retryable after mark-sent fails', async (mode) => {
		const store = createOrganizationInvitationEmailOutboxStore();
		const sendEmail = vi.fn().mockResolvedValue(undefined);
		store.markInvitationEmailDeliverySent = async () => {
			throw new Error('acknowledgement unavailable');
		};
		const retryInput = {
			outboxId: 'outbox-1',
			origin: 'http://localhost:5173',
			invitation: organizationInvitationFixture(),
			organizationName: 'Alpha Company',
			invitedByEmail: null,
			now: AUTH_WORKFLOW_NOW
		};
		if (mode === 'retry')
			await store.insertInvitationEmailDelivery({
				organizationId: 'org-1',
				invitationId: 'invite-1',
				recipient: 'invitee@example.mil',
				createdAt: AUTH_WORKFLOW_NOW
			});
		const result =
			mode === 'retry'
				? await retryOrganizationInvitationOutboxDelivery(store, sendEmail, retryInput)
				: await sendOrganizationInvitationOutboxDelivery(store, sendEmail, {
						organizationId: 'org-1',
						invitationId: 'invite-1',
						email: 'invitee@example.mil',
						organizationName: 'Alpha Company',
						invitedByEmail: null,
						inviteUrl: 'https://trooptotask.test/auth/login',
						requiresAccountSetup: false,
						now: AUTH_WORKFLOW_NOW
					});
		expect(result).toMatchObject({ status: 'sent_recording_failed', error: 'acknowledgement unavailable' });
		expect(store.records[0]).toMatchObject({
			status: 'sent_recording_failed',
			attemptCount: 1,
			sentAt: AUTH_WORKFLOW_NOW,
			updatedAt: AUTH_WORKFLOW_NOW
		});
		expect(await retryOrganizationInvitationOutboxDelivery(store, sendEmail, retryInput)).toEqual({
			status: 'not-retryable'
		});
		expect(sendEmail).toHaveBeenCalledTimes(1);
	});
});
