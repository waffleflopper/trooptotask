import type { IdentityPlatformAccountEmailPort } from '$features/identity/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getAuthConfirmRedirectTo } from '$features/identity/index.server';
import { createPlatformUserIdentityCommands } from './userIdentityCommands.server';

const USER_ID = '11111111-1111-4111-8111-111111111111';

function makeCommands(options: Partial<IdentityPlatformAccountEmailPort> = {}) {
	const audit = vi.fn();
	const store: IdentityPlatformAccountEmailPort = {
		getUserEmailById: vi.fn().mockResolvedValue({ status: 'found', email: 'soldier@example.mil' }),
		sendPasswordResetEmail: vi.fn().mockResolvedValue({ ok: true }),
		removeTwoFactorAndSessions: vi.fn().mockResolvedValue('removed'),
		sendTwoFactorResetNotice: vi.fn().mockResolvedValue({ ok: true }),
		...options
	};

	return {
		audit,
		store,
		commands: createPlatformUserIdentityCommands({
			store,
			checkRateLimit: async () => false,
			audit: { log: audit },
			confirmationUrl: getAuthConfirmRedirectTo
		})
	};
}

describe('PlatformUserIdentityCommands', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.unstubAllEnvs();
	});

	it('rate-limits password reset before another identity lookup or OTP replacement', async () => {
		const store = {
			getUserEmailById: vi.fn(),
			sendPasswordResetEmail: vi.fn(),
			removeTwoFactorAndSessions: vi.fn(),
			sendTwoFactorResetNotice: vi.fn()
		};
		const audit = vi.fn();
		const commands = createPlatformUserIdentityCommands({
			store,
			audit: { log: audit },
			confirmationUrl: getAuthConfirmRedirectTo,
			checkRateLimit: async () => true
		});
		await expect(
			commands.sendPasswordReset({ userId: USER_ID, inboundOrigin: 'https://app.example.test' })
		).resolves.toMatchObject({ status: 'rate_limited' });
		expect(store.getUserEmailById).not.toHaveBeenCalled();
		expect(store.sendPasswordResetEmail).not.toHaveBeenCalled();
		expect(audit).not.toHaveBeenCalled();
	});

	it('sends password reset with the app-owned recovery redirect and audits after the provider send succeeds', async () => {
		const audit = vi.fn();
		const sendPasswordResetEmail = vi.fn(async () => {
			expect(audit).not.toHaveBeenCalled();
			return { ok: true } as const;
		});
		const store: IdentityPlatformAccountEmailPort = {
			getUserEmailById: vi.fn().mockResolvedValue({ status: 'found', email: 'soldier@example.mil' }),
			sendPasswordResetEmail,
			removeTwoFactorAndSessions: vi.fn(),
			sendTwoFactorResetNotice: vi.fn()
		};
		const commands = createPlatformUserIdentityCommands({
			store,
			checkRateLimit: async () => false,
			audit: { log: audit },
			confirmationUrl: getAuthConfirmRedirectTo
		});

		const result = await commands.sendPasswordReset({
			userId: USER_ID,
			inboundOrigin: 'http://localhost:4173'
		});

		expect(result).toEqual({
			status: 'sent',
			email: 'soldier@example.mil',
			message: 'Password reset email sent'
		});
		expect(store.sendPasswordResetEmail).toHaveBeenCalledWith({
			userId: USER_ID,
			email: 'soldier@example.mil',
			redirectTo: 'http://localhost:4173/auth/confirm?type=recovery&next=%2Fauth%2Freset-password'
		});
		expect(audit).toHaveBeenCalledWith({
			action: 'admin.user.password_reset',
			resourceType: 'user',
			resourceId: USER_ID,
			details: { targetEmail: 'soldier@example.mil' },
			severity: 'warning'
		});
	});

	it('honors APP_PUBLIC_ORIGIN when deriving provider redirects', async () => {
		vi.stubEnv('APP_PUBLIC_ORIGIN', 'https://trooptotask.org');
		const { commands, store } = makeCommands();

		await commands.sendPasswordReset({
			userId: USER_ID,
			inboundOrigin: 'https://admin.trooptotask.org'
		});

		expect(store.sendPasswordResetEmail).toHaveBeenCalledWith({
			userId: USER_ID,
			email: 'soldier@example.mil',
			redirectTo: 'https://trooptotask.org/auth/confirm?type=recovery&next=%2Fauth%2Freset-password'
		});
	});

	it('returns not-found without sending provider email or auditing when the user email is missing', async () => {
		const { audit, commands, store } = makeCommands({
			getUserEmailById: vi.fn().mockResolvedValue({ status: 'not_found' })
		});

		await expect(
			commands.sendPasswordReset({
				userId: USER_ID,
				inboundOrigin: 'http://localhost:4173'
			})
		).resolves.toEqual({ status: 'not_found' });

		expect(store.sendPasswordResetEmail).not.toHaveBeenCalled();
		expect(audit).not.toHaveBeenCalled();
	});

	it('does not audit provider send failures and returns a sanitized command result', async () => {
		const { audit, commands } = makeCommands({
			sendPasswordResetEmail: vi.fn().mockResolvedValue({ ok: false, message: 'raw provider timeout secret' })
		});

		await expect(
			commands.sendPasswordReset({
				userId: USER_ID,
				inboundOrigin: 'http://localhost:4173'
			})
		).resolves.toEqual({ status: 'provider_error', message: 'Failed to send password reset' });

		expect(JSON.stringify(audit.mock.calls)).not.toContain('soldier@example.mil');
		expect(audit).not.toHaveBeenCalled();
	});
});

it('keeps an already-sent reset distinct from a provider failure when required audit fails', async () => {
	const { commands, audit, store } = makeCommands();
	audit.mockRejectedValue(new Error('Audit unavailable'));
	await expect(
		commands.sendPasswordReset({ userId: USER_ID, inboundOrigin: 'http://localhost' })
	).resolves.toMatchObject({
		status: 'email_sent_audit_failed',
		email: 'soldier@example.mil'
	});
	expect(store.sendPasswordResetEmail).toHaveBeenCalled();
});

describe('resetTwoFactor', () => {
	it('removes the factor, emails the member, and audits the reset after both', async () => {
		const order: string[] = [];
		const { commands, store, audit } = makeCommands({
			removeTwoFactorAndSessions: vi.fn(async () => (order.push('remove'), 'removed' as const)),
			sendTwoFactorResetNotice: vi.fn(async () => (order.push('notice'), { ok: true }))
		});
		audit.mockImplementation(async () => void order.push('audit'));

		await expect(commands.resetTwoFactor({ userId: USER_ID })).resolves.toMatchObject({ status: 'reset' });

		expect(order).toEqual(['remove', 'notice', 'audit']);
		expect(store.removeTwoFactorAndSessions).toHaveBeenCalledWith(USER_ID);
		expect(store.sendTwoFactorResetNotice).toHaveBeenCalledWith('soldier@example.mil');
		expect(audit).toHaveBeenCalledWith({
			action: 'admin.user.mfa_reset',
			resourceType: 'user',
			resourceId: USER_ID,
			details: { targetEmail: 'soldier@example.mil', memberNotified: true },
			severity: 'warning'
		});
	});

	it.each([
		{ removal: 'none', status: 'not_enrolled' },
		{ removal: 'provider_error', status: 'provider_error' }
	] as const)('sends nothing and audits nothing when removal is $removal', async ({ removal, status }) => {
		const { commands, store, audit } = makeCommands({ removeTwoFactorAndSessions: vi.fn().mockResolvedValue(removal) });
		await expect(commands.resetTwoFactor({ userId: USER_ID })).resolves.toEqual({ status });
		expect(store.sendTwoFactorResetNotice).not.toHaveBeenCalled();
		expect(audit).not.toHaveBeenCalled();
	});

	it('records an incomplete reset without emailing the member, and tells the operator to retry', async () => {
		const { commands, store, audit } = makeCommands({
			removeTwoFactorAndSessions: vi.fn().mockResolvedValue('incomplete')
		});
		await expect(commands.resetTwoFactor({ userId: USER_ID })).resolves.toMatchObject({ status: 'incomplete' });
		expect(store.sendTwoFactorResetNotice).not.toHaveBeenCalled();
		expect(audit).toHaveBeenCalledWith({
			action: 'admin.user.mfa_reset',
			resourceType: 'user',
			resourceId: USER_ID,
			details: { targetEmail: 'soldier@example.mil', completed: false },
			severity: 'warning'
		});
	});

	it.each([
		{ lookup: { status: 'not_found' }, status: 'not_found' },
		{ lookup: { status: 'provider_error', message: 'private' }, status: 'provider_error' }
	] as const)('removes no factor when the account lookup is $lookup.status', async ({ lookup, status }) => {
		const { commands, store } = makeCommands({ getUserEmailById: vi.fn().mockResolvedValue(lookup) });
		await expect(commands.resetTwoFactor({ userId: USER_ID })).resolves.toEqual({ status });
		expect(store.removeTwoFactorAndSessions).not.toHaveBeenCalled();
	});

	it('still audits a completed reset when the member email fails, and says so', async () => {
		const { commands, audit } = makeCommands({ sendTwoFactorResetNotice: vi.fn().mockResolvedValue({ ok: false }) });
		const result = await commands.resetTwoFactor({ userId: USER_ID });
		expect(result).toMatchObject({ status: 'reset', message: expect.stringContaining('could not be sent') });
		expect(audit).toHaveBeenCalledWith(
			expect.objectContaining({ details: { targetEmail: 'soldier@example.mil', memberNotified: false } })
		);
	});

	it('still audits a completed reset when sending the email throws', async () => {
		const { commands, audit } = makeCommands({
			sendTwoFactorResetNotice: vi.fn().mockRejectedValue(new Error('Mail unavailable'))
		});
		const result = await commands.resetTwoFactor({ userId: USER_ID });
		expect(result).toMatchObject({ status: 'reset', message: expect.stringContaining('could not be sent') });
		expect(audit).toHaveBeenCalledWith(
			expect.objectContaining({ details: expect.objectContaining({ memberNotified: false }) })
		);
	});

	it('reports a completed reset whose required audit failed, after still emailing the member', async () => {
		const { commands, audit, store } = makeCommands();
		audit.mockRejectedValue(new Error('Audit unavailable'));
		await expect(commands.resetTwoFactor({ userId: USER_ID })).resolves.toMatchObject({ status: 'reset_audit_failed' });
		expect(store.sendTwoFactorResetNotice).toHaveBeenCalled();
	});
});
