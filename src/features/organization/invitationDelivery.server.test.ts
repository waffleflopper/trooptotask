import { afterEach, describe, expect, it, vi } from 'vitest';
import { sendOrganizationInvitationEmail, sendOrganizationInvitationOutboxDelivery } from './invitationDelivery.server';
import { AUTH_WORKFLOW_NOW, createOrganizationInvitationEmailOutboxStore } from './authWorkflowFixtures.test-support';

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
});

describe('successful sends with failed persistence', () => {
	it('records delivery as sent_recording_failed after mark-sent fails', async () => {
		const store = createOrganizationInvitationEmailOutboxStore();
		const sendEmail = vi.fn().mockResolvedValue(undefined);
		store.markInvitationEmailDeliverySent = async () => {
			throw new Error('acknowledgement unavailable');
		};
		const result = await sendOrganizationInvitationOutboxDelivery(store, sendEmail, {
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
		expect(sendEmail).toHaveBeenCalledTimes(1);
	});
});
