vi.mock('$lib/server/supabase', () => ({ getAdminClient: () => ({ rpc: attemptStore.rpc }) }));
import { attemptStore } from '../../../../features/identity/test-support/passwordAttempt';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { passwordSessionToken } from '../../../../features/identity/test-support/passwordSession';
import { passwordCompletionState } from '$features/identity/index.server';
import { auditLog } from '$lib/audit/index.server';
import { POST } from './+server';
vi.mock('$env/dynamic/private', () => ({ env: process.env }));
vi.mock('$features/identity/passwordProof.server', () => ({ verifyPasswordProof: async () => 'accepted' }));
vi.mock('$features/identity/passwordUpdateRateLimit.server', () => ({
	checkPasswordUpdateRateLimit: async () => ({ limited: false })
}));
vi.mock('$lib/audit/index.server', () => ({ auditLog: vi.fn() }));
function fixture(flow: 'recovery' | 'invite' | null = 'recovery') {
	const user = { id: 'actor', email: 'actor@example.test' };
	const auth = {
		updateUser: vi.fn().mockResolvedValue({ data: { user }, error: null }),
		admin: { signOut: vi.fn().mockResolvedValue({ error: null }) },
		mfa: {
			getAuthenticatorAssuranceLevel: vi
				.fn()
				.mockResolvedValue({ data: { currentLevel: 'aal2', nextLevel: 'aal2' }, error: null })
		}
	};
	const locals = {
		user,
		session: { user, access_token: passwordSessionToken(user.id), expires_at: Date.now() / 1000 + 60 },
		authFlow: flow,
		supabase: { auth }
	};
	const jar = new Map<string, string>();
	const cookies = {
		get: (name: string) => jar.get(name),
		set: vi.fn((name: string, value: string) => {
			jar.set(name, value);
		}),
		delete: vi.fn((name: string) => {
			jar.delete(name);
		})
	};
	const event = (body: unknown = { password: 'NewPassword12' }) =>
		({
			request: new Request('https://app.invalid/api/auth/update-password', {
				method: 'POST',
				body: JSON.stringify(body)
			}),
			locals,
			cookies,
			getClientAddress: () => '192.0.2.1'
		}) as unknown as Parameters<typeof POST>[0];
	const state = () => passwordCompletionState(locals as unknown as App.Locals);
	return { auth, locals, jar, cookies, event, state };
}
beforeEach(() => {
	vi.mocked(auditLog).mockClear();
	vi.stubEnv('PASSKEYS_ENABLED', '');
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date('2026-09-17T12:00:00Z'));
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
});
it.each([undefined, { error: { message: 'private' } }])(
	'retains confirmed mutation and retries only revocation for result %#',
	async (result) => {
		const h = fixture();
		h.auth.admin.signOut.mockResolvedValueOnce(result);
		const partial = await POST(h.event());
		expect(partial.status).toBe(202);
		expect(await partial.json()).toMatchObject({
			ok: false,
			passwordUpdated: true,
			code: 'session_revocation_pending'
		});
		expect(h.cookies.delete).not.toHaveBeenCalled();
		expect(await h.state()).toBe('pending');
		expect(JSON.stringify(attemptStore.row)).not.toContain('NewPassword12');
		const retry = await POST(h.event({ action: 'complete' }));
		expect(await retry.json()).toEqual({ ok: true });
		expect(h.auth.updateUser).toHaveBeenCalledOnce();
		expect(await h.state()).toBe('complete');
		const marker = h.cookies.get('ttt_pending_auth_flow')!;
		expect(JSON.parse(Buffer.from(marker.split('.')[0], 'base64url').toString('utf8'))).toMatchObject({
			flow: 'complete',
			userId: 'actor',
			sessionId: '00000000-0000-4000-8000-000000000001'
		});
		expect(marker.split('.')[1]).toMatch(/^[\w-]+$/);
		h.locals.authFlow = null;
		const replay = await POST(h.event({ password: 'DifferentPassword12' }));
		expect(await replay.json()).toEqual({ ok: true });
		expect(h.auth.updateUser).toHaveBeenCalledOnce();
		expect(h.auth.admin.signOut).toHaveBeenCalledTimes(2);
	}
);
it('contains revocation exceptions and retains the same attempt through a fresh request', async () => {
	const h = fixture();
	h.auth.admin.signOut.mockRejectedValueOnce(Error('private credentials'));
	expect(await (await POST(h.event())).text()).not.toContain('private');
	expect(await h.state()).toBe('pending');
	expect((await POST(h.event({ action: 'complete' }))).status).toBe(200);
	expect(h.auth.updateUser).toHaveBeenCalledOnce();
});
it('requires fresh MFA on continuation and accepts the upgraded token for the same session', async () => {
	const h = fixture();
	h.auth.admin.signOut.mockResolvedValueOnce({ error: { message: 'outage' } });
	await POST(h.event());
	h.auth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValueOnce({
		data: { currentLevel: 'aal1', nextLevel: 'aal2' },
		error: null
	});
	expect((await POST(h.event({ action: 'complete' }))).status).toBe(403);
	expect(h.auth.admin.signOut).toHaveBeenCalledOnce();
	h.locals.session.access_token = passwordSessionToken('actor', 'upgraded');
	expect((await POST(h.event({ action: 'complete' }))).status).toBe(200);
	expect(h.auth.updateUser).toHaveBeenCalledOnce();
});
it.each(['expired', 'wrong flow'] as const)('blocks %s without restarting mutation', async (failure) => {
	const h = fixture();
	h.auth.admin.signOut.mockResolvedValueOnce({ error: { message: 'outage' } });
	await POST(h.event());
	if (failure === 'expired') {
		vi.setSystemTime(new Date('2026-09-17T12:01:00Z'));
		h.locals.session.expires_at += 60;
	}
	if (failure === 'wrong flow') h.locals.authFlow = 'invite';
	expect((await POST(h.event())).status).toBe(409);
	expect(h.auth.updateUser).toHaveBeenCalledOnce();
	expect(h.auth.admin.signOut).toHaveBeenCalledOnce();
	expect(h.cookies.delete).not.toHaveBeenCalled();
});
it.each(['actor', 'session'] as const)('does not grant completion to another %s', async (changed) => {
	const h = fixture();
	h.auth.admin.signOut.mockResolvedValueOnce({ error: { message: 'outage' } });
	await POST(h.event());
	if (changed === 'actor') {
		h.locals.user.id = 'other';
		h.locals.session.access_token = passwordSessionToken('other');
	} else h.locals.session.access_token = passwordSessionToken('actor', 'other', '00000000-0000-4000-8000-000000000002');
	expect(await h.state()).toBe(changed === 'actor' ? null : 'expired');
	expect((await POST(h.event({ action: 'complete' }))).status).toBe(409);
	expect(h.auth.admin.signOut).toHaveBeenCalledOnce();
	expect(h.auth.updateUser).toHaveBeenCalledOnce();
});
it('only allows an explicit fresh start after completion outside a pending auth flow', async () => {
	const h = fixture('invite');
	h.auth.admin.signOut.mockResolvedValueOnce({ error: { message: 'outage' } });
	await POST(h.event());
	expect((await POST(h.event({ action: 'restart' }))).status).toBe(409);
	await POST(h.event({ action: 'complete' }));
	expect((await POST(h.event({ action: 'restart' }))).status).toBe(409);
	h.locals.authFlow = null;
	expect((await POST(h.event({ action: 'restart' }))).status).toBe(200);
	expect(await h.state()).toBeNull();
	expect(h.auth.updateUser).toHaveBeenCalledOnce();
});

it('starts another recovery immediately after a completed change in a previous session', async () => {
	const h = fixture();
	expect((await POST(h.event())).status).toBe(200);
	h.locals.session.access_token = passwordSessionToken('actor', 'fresh', '00000000-0000-4000-8000-000000000002');
	expect(await h.state()).toBeNull();
	expect((await POST(h.event({ password: 'FreshRecovery12' }))).status).toBe(200);
	expect(h.auth.updateUser).toHaveBeenLastCalledWith({
		password: 'FreshRecovery12',
		data: { ttt_password_attempt: expect.any(String) }
	});
	expect(await h.state()).toBe('complete');
});

it.each(['pending'] as const)('does not restart another session’s unfinished %s attempt', async (state) => {
	const h = fixture();
	h.auth.admin.signOut.mockResolvedValueOnce({ error: { message: 'outage' } });
	await POST(h.event());
	attemptStore.row!.state = state;
	h.locals.session.access_token = passwordSessionToken('actor', 'fresh', '00000000-0000-4000-8000-000000000002');
	expect((await POST(h.event({ action: 'restart' }))).status).toBe(409);
	expect(h.auth.updateUser).toHaveBeenCalledOnce();
	expect(attemptStore.row!.state).toBe(state);
});

it('does not revoke if the attempt expires while fresh assurance is checked', async () => {
	const h = fixture();
	h.auth.admin.signOut.mockResolvedValueOnce({ error: { message: 'outage' } });
	await POST(h.event());
	h.locals.session.expires_at += 120;
	h.auth.mfa.getAuthenticatorAssuranceLevel.mockImplementationOnce(async () => {
		vi.setSystemTime(new Date('2026-09-17T12:01:00Z'));
		return { data: { currentLevel: 'aal2', nextLevel: 'aal2' }, error: null };
	});
	expect((await POST(h.event({ action: 'complete' }))).status).toBe(409);
	expect(h.auth.admin.signOut).toHaveBeenCalledOnce();
	expect(h.auth.updateUser).toHaveBeenCalledOnce();
});
it('records a confirmed password without attempting revocation after expiry during mutation', async () => {
	const h = fixture();
	h.auth.updateUser.mockImplementationOnce(async () => {
		vi.setSystemTime(new Date('2026-09-17T12:01:00Z'));
		return { data: { user: h.locals.user }, error: null };
	});
	const response = await POST(h.event());
	expect(response.status).toBe(409);
	expect(h.auth.admin.signOut).not.toHaveBeenCalled();
	expect(await h.state()).toBe('expired');
	expect(h.cookies.delete).not.toHaveBeenCalled();
});

/*
 * An account with saved passkeys and someone else's session. Signing out other sessions ends that session,
 * and a passkey that still exists can start another one.
 */
function withPasskeys(flow: Parameters<typeof fixture>[0] = 'recovery', saved = ['phone', 'intruder']) {
	vi.stubEnv('PASSKEYS_ENABLED', 'true');
	const h = fixture(flow);
	const account = { passkeys: new Set(saved), intruderSignedIn: true };
	const passkey = {
		list: vi.fn(async () => ({ data: [...account.passkeys].map((id) => ({ id })), error: null })),
		delete: vi.fn(async ({ passkeyId }: { passkeyId: string }) => {
			account.passkeys.delete(passkeyId);
			return { error: null as { status: number } | null };
		})
	};
	h.auth.admin.signOut.mockImplementation(async () => {
		account.intruderSignedIn = false;
		return { error: null };
	});
	Object.assign(h.auth, { passkey });
	return { ...h, account, passkey };
}
const audited = () => vi.mocked(auditLog).mock.calls.map(([event]) => event);

it('removes every passkey and ends the other sessions when a recovery changes the password', async () => {
	const h = withPasskeys();
	expect((await POST(h.event())).status).toBe(200);
	expect(h.account).toEqual({ passkeys: new Set(), intruderSignedIn: false });
	expect(h.auth.admin.signOut).toHaveBeenCalledWith(h.locals.session.access_token, 'others');
	expect(await h.state()).toBe('complete');
	expect(audited()).toEqual([
		expect.objectContaining({
			action: 'auth.passkey_removed',
			details: { method: 'password_recovery', count: 2 }
		})
	]);
});

it('removes a passkey added just before the other sessions ended', async () => {
	const h = withPasskeys('recovery', []);
	h.auth.admin.signOut.mockImplementationOnce(async () => {
		h.account.passkeys.add('added-late');
		return { error: null };
	});
	expect((await POST(h.event())).status).toBe(200);
	expect(h.account.passkeys).toEqual(new Set());
});

it('ends a session that a passkey started while the passkeys were being removed', async () => {
	const h = withPasskeys();
	h.passkey.delete.mockImplementationOnce(async ({ passkeyId }) => {
		h.account.intruderSignedIn = true;
		h.account.passkeys.delete(passkeyId);
		return { error: null };
	});
	expect((await POST(h.event())).status).toBe(200);
	expect(h.account).toEqual({ passkeys: new Set(), intruderSignedIn: false });
});

it('accepts a passkey that was already removed by the time it is deleted', async () => {
	const h = withPasskeys();
	h.passkey.delete.mockImplementationOnce(async ({ passkeyId }) => {
		h.account.passkeys.delete(passkeyId);
		return { error: { status: 404 } };
	});
	expect((await POST(h.event())).status).toBe(200);
	expect(h.account.passkeys).toEqual(new Set());
});

it.each([
	{ failure: 'is refused', fail: async () => ({ error: { status: 500 } }) },
	{ failure: 'throws', fail: () => Promise.reject(Error('private')) }
])('removes the other passkeys and ends the session one started when a removal $failure', async ({ fail }) => {
	const h = withPasskeys();
	h.passkey.delete.mockImplementationOnce(fail).mockImplementationOnce(async ({ passkeyId }) => {
		h.account.intruderSignedIn = true;
		h.account.passkeys.delete(passkeyId);
		return { error: null };
	});
	expect((await POST(h.event())).status).toBe(202);
	expect(h.account).toEqual({ passkeys: new Set(['phone']), intruderSignedIn: false });
	expect(await h.state()).toBe('pending');
	expect(audited()).toEqual([
		expect.objectContaining({
			action: 'auth.passkey_removed',
			details: { method: 'password_recovery', count: 1 }
		}),
		expect.objectContaining({ action: 'auth.passkey_removal_failed' })
	]);
});

it.each([
	{
		failure: 'the list cannot be read',
		arm: (h: ReturnType<typeof withPasskeys>) =>
			h.passkey.list.mockResolvedValueOnce({ data: null as never, error: { status: 500 } as never })
	},
	{
		failure: 'the list request throws',
		arm: (h: ReturnType<typeof withPasskeys>) => h.passkey.list.mockRejectedValueOnce(Error('private'))
	},
	{
		failure: 'a removal is refused',
		arm: (h: ReturnType<typeof withPasskeys>) => h.passkey.delete.mockResolvedValueOnce({ error: { status: 500 } })
	},
	{
		failure: 'removals report success and change nothing',
		arm: (h: ReturnType<typeof withPasskeys>) => {
			// Three passes over two passkeys.
			for (let i = 0; i < 6; i++) h.passkey.delete.mockResolvedValueOnce({ error: null });
		}
	}
])('does not report the recovery complete when $failure, and finishes on retry', async ({ arm }) => {
	const h = withPasskeys();
	arm(h);
	const partial = await POST(h.event());
	expect(partial.status).toBe(202);
	expect(await partial.json()).toEqual({
		ok: false,
		passwordUpdated: true,
		code: 'session_revocation_pending',
		error: 'Your password changed, but your passkeys could not be removed. Try again.'
	});
	expect(audited()).toContainEqual(expect.objectContaining({ action: 'auth.passkey_removal_failed' }));
	expect(await h.state()).toBe('pending');
	expect(h.cookies.delete).not.toHaveBeenCalled();

	const retry = await POST(h.event({ action: 'complete' }));
	expect(await retry.json()).toEqual({ ok: true });
	expect(h.account).toEqual({ passkeys: new Set(), intruderSignedIn: false });
	expect(h.auth.updateUser).toHaveBeenCalledOnce();
});

it.each([
	{ change: 'a recovery with passkeys switched off', flow: 'recovery', enabled: '' },
	{ change: 'an invite', flow: 'invite', enabled: 'true' },
	{ change: 'a signed-in password change', flow: null, enabled: 'true' }
] as const)('leaves passkeys alone during $change', async ({ flow, enabled }) => {
	const h = withPasskeys(flow);
	vi.stubEnv('PASSKEYS_ENABLED', enabled);
	const response = await POST(
		h.event({ currentPassword: 'OldPassword12', password: 'NewPassword12', confirmPassword: 'NewPassword12' })
	);
	expect(response.status).toBe(200);
	expect(h.passkey.list).not.toHaveBeenCalled();
	expect(h.account.passkeys).toEqual(new Set(['phone', 'intruder']));
	expect(h.auth.admin.signOut).toHaveBeenCalledExactlyOnceWith(h.locals.session.access_token, 'others');
});
