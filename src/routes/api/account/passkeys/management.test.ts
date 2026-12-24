import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { readIdentityPasskeys } from '$features/identity/index.server';
import { passwordSessionToken } from '$features/identity/test-support/passwordSession';
import { POST as add } from './+server';
import { DELETE as remove, PATCH as rename } from './[id]/+server';
import { POST as start } from './options/+server';

const { audit, limit, passwordProof, mail } = vi.hoisted(() => ({
	audit: vi.fn(),
	limit: vi.fn(),
	passwordProof: vi.fn(),
	mail: vi.fn()
}));
vi.mock('$env/dynamic/private', () => ({ env: process.env }));
vi.mock('$lib/audit/index.server', () => ({ auditLog: audit }));
vi.mock('$lib/server/supabase', () => ({ getAdminClient: () => ({ rpc: limit }) }));
vi.mock('$features/identity/passwordProof.server', () => ({ verifyPasswordProof: passwordProof }));

const userId = '11111111-1111-4111-8111-111111111111';
const passkeyId = '33333333-3333-4333-8333-333333333333';
const sessionA = '44444444-4444-4444-8444-444444444444';
const sessionB = '55555555-5555-4555-8555-555555555555';
const attestation = {
	id: 'credential',
	rawId: 'credential',
	type: 'public-key',
	response: { clientDataJSON: 'client', attestationObject: 'attestation' }
};

function account({ twoFactor = false, admitted = true, sessionId = sessionA } = {}) {
	const passkey = {
		startRegistration: vi.fn().mockResolvedValue({
			data: { challenge_id: 'challenge', options: { authenticatorSelection: { residentKey: 'required' } } },
			error: null
		}),
		verifyRegistration: vi
			.fn()
			.mockResolvedValue({ data: { id: passkeyId, created_at: '2026-10-01T00:00:00Z' }, error: null }),
		list: vi.fn().mockResolvedValue({ data: [{ id: passkeyId, created_at: '2026-10-01T00:00:00Z' }], error: null }),
		update: vi.fn().mockResolvedValue({ data: {}, error: null }),
		delete: vi.fn().mockResolvedValue({ data: null, error: null })
	};
	const mfa = {
		listFactors: vi.fn().mockResolvedValue({
			data: { all: twoFactor ? [{ id: 'totp', factor_type: 'totp', status: 'verified' }] : [] },
			error: null
		}),
		challengeAndVerify: vi.fn(async ({ code }: { code: string }) => ({
			error: code === '123456' ? null : { code: 'mfa_verification_failed' }
		}))
	};
	const user = { id: userId, email: 'owner@example.test' };
	const locals = {
		actor: admitted ? { userId } : null,
		user,
		session: { user, access_token: passwordSessionToken(userId, 'a', sessionId) },
		supabase: { auth: { passkey, mfa } }
	};
	async function call(handler: unknown, body: unknown) {
		const response = await (handler as (event: unknown) => Promise<Response>)({
			request: new Request('http://localhost/api/account/passkeys', { method: 'POST', body: JSON.stringify(body) }),
			locals,
			params: { id: passkeyId },
			getClientAddress: () => '198.51.100.1'
		});
		return { status: response.status, body: (await response.json()) as Record<string, unknown> };
	}
	return { passkey, mfa, locals, call };
}

/* The promises the app asks Vercel to finish after it has answered. */
let afterResponse: Promise<unknown>[] = [];
Object.assign(globalThis, {
	[Symbol.for('@vercel/request-context')]: {
		get: () => ({ waitUntil: (work: Promise<unknown>) => void afterResponse.push(work) })
	}
});

async function addPasskey(a: ReturnType<typeof account>) {
	const { body } = await a.call(start, { password: 'right' });
	return a.call(add, { ticket: body.ticket, credential: attestation });
}

beforeEach(() => {
	vi.resetAllMocks();
	afterResponse = [];
	vi.stubGlobal('fetch', mail.mockResolvedValue({ ok: true, status: 200 }));
	vi.stubEnv('RESEND_API_KEY', 'synthetic-resend-key');
	vi.stubEnv('RESEND_FROM_EMAIL', 'TroopToTask <noreply@example.test>');
	vi.stubEnv('PASSKEYS_ENABLED', 'true');
	limit.mockResolvedValue({ data: [{ limited: false, retry_after_ms: 0 }], error: null });
	passwordProof.mockImplementation(async (_id, _email, password) => (password === 'right' ? 'accepted' : 'incorrect'));
});
afterEach(() => vi.useRealTimers());

describe('managing passkeys', () => {
	it('refuses every change while the switch is off', async () => {
		vi.stubEnv('PASSKEYS_ENABLED', '');
		const a = account();
		const results = [
			await a.call(start, { password: 'right' }),
			await a.call(add, { ticket: 'x', credential: attestation }),
			await a.call(rename, { name: 'Phone' }),
			await a.call(remove, { password: 'right' })
		];
		expect(results.map(({ status }) => status)).toEqual([404, 404, 404, 404]);
		for (const method of Object.values(a.passkey)) expect(method).not.toHaveBeenCalled();
	});

	it('refuses a session that is not fully signed in, such as an unfinished invite or recovery', async () => {
		const a = account({ admitted: false });
		const results = [
			await a.call(start, { password: 'right' }),
			await a.call(add, { ticket: 'x', credential: attestation }),
			await a.call(rename, { name: 'Phone' }),
			await a.call(remove, { password: 'right' })
		];
		expect(results.map(({ status }) => status)).toEqual([401, 401, 401, 401]);
		for (const method of Object.values(a.passkey)) expect(method).not.toHaveBeenCalled();
	});

	it.each([
		['adding', start],
		['removing', remove]
	])('needs the current password before %s', async (_, handler) => {
		const a = account();
		expect(await a.call(handler, {})).toMatchObject({ status: 400, body: { proof: 'password' } });
		expect(await a.call(handler, { password: 'wrong' })).toMatchObject({ status: 401 });
		expect(a.passkey.startRegistration).not.toHaveBeenCalled();
		expect(a.passkey.delete).not.toHaveBeenCalled();
	});

	it.each([
		['adding', start],
		['removing', remove]
	])('needs a current code, not the password, before %s with two-factor on', async (_, handler) => {
		const a = account({ twoFactor: true });
		expect(await a.call(handler, { password: 'right' })).toMatchObject({ status: 400, body: { proof: 'code' } });
		expect(await a.call(handler, { code: '000000' })).toMatchObject({ status: 401 });
		expect(a.passkey.startRegistration).not.toHaveBeenCalled();
		expect(a.passkey.delete).not.toHaveBeenCalled();
		expect(passwordProof).not.toHaveBeenCalled();
		expect((await a.call(handler, { code: '123456' })).status).toBe(200);
	});

	it('requires the person check, then saves the passkey from the ticket it issued', async () => {
		const a = account();
		const started = await a.call(start, { password: 'right' });
		expect(started.body.options).toEqual({
			authenticatorSelection: { residentKey: 'required', userVerification: 'required' }
		});
		const added = await a.call(add, { ticket: started.body.ticket, credential: attestation });
		expect(added.status).toBe(201);
		expect(a.passkey.verifyRegistration).toHaveBeenCalledWith({
			challengeId: 'challenge',
			credential: { ...attestation, clientExtensionResults: {} }
		});
		expect(audit.mock.calls.map(([event]) => event.action)).toEqual(['auth.passkey_added']);
	});

	it('refuses a ticket that was changed, or issued to another session', async () => {
		const issued = String((await account().call(start, { password: 'right' })).body.ticket);
		const [payload, signature] = issued.split('.');
		const moved = JSON.parse(Buffer.from(payload!, 'base64url').toString()) as object;
		const forged = `${Buffer.from(JSON.stringify({ ...moved, sessionId: sessionB })).toString('base64url')}.${signature}`;
		const other = account({ sessionId: sessionB });
		for (const ticket of [issued, forged, 'not-a-ticket']) {
			expect((await other.call(add, { ticket, credential: attestation })).status).toBe(409);
		}
		expect(other.passkey.verifyRegistration).not.toHaveBeenCalled();
	});

	it('accepts a ticket for five minutes and no longer', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-10-01T12:00:00Z'));
		const a = account();
		const ticket = (await a.call(start, { password: 'right' })).body.ticket;

		vi.setSystemTime(new Date('2026-10-01T12:05:00Z'));
		expect((await a.call(add, { ticket, credential: attestation })).status).toBe(409);
		expect(a.passkey.verifyRegistration).not.toHaveBeenCalled();
		vi.setSystemTime(new Date('2026-10-01T12:04:59Z'));
		expect((await a.call(add, { ticket, credential: attestation })).status).toBe(201);
	});

	it('reads the saved passkeys only while the switch is on', async () => {
		const a = account();
		const read = () => readIdentityPasskeys(a.locals as unknown as Parameters<typeof readIdentityPasskeys>[0]);
		expect(await read()).toMatchObject({ status: 'ready', passkeys: [{ id: passkeyId }] });
		vi.stubEnv('PASSKEYS_ENABLED', '');
		a.passkey.list.mockClear();
		expect(await read()).toBeNull();
		expect(a.passkey.list).not.toHaveBeenCalled();
	});

	it('removes a passkey after proof and records it', async () => {
		const a = account();
		expect((await a.call(remove, { password: 'right' })).status).toBe(200);
		expect(a.passkey.delete).toHaveBeenCalledWith({ passkeyId });
		expect(audit.mock.calls.map(([event]) => event.action)).toEqual(['auth.passkey_removed']);
	});

	it('renames without proof and rejects an empty name', async () => {
		const a = account();
		expect((await a.call(rename, { name: '  ' })).status).toBe(400);
		expect((await a.call(rename, { name: '  Work phone  ' })).status).toBe(200);
		expect(a.passkey.update.mock.calls).toEqual([[{ passkeyId, friendlyName: 'Work phone' }]]);
	});
});

describe('telling the owner a passkey was added', () => {
	it('sends one email that says when, and what to do, with nothing to click', async () => {
		vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-01T00:00:00Z') });
		onTestFinished(() => void vi.useRealTimers());
		const a = account();
		a.passkey.verifyRegistration.mockResolvedValue({ data: { id: passkeyId, created_at: 'not-a-date' }, error: null });
		expect((await addPasskey(a)).status).toBe(201);
		await Promise.all(afterResponse);
		expect(afterResponse).toHaveLength(1);
		expect(mail).toHaveBeenCalledOnce();
		const message = JSON.parse(mail.mock.calls[0]![1].body) as { to: string[]; text: string; html: string };
		expect(message.to).toEqual(['owner@example.test']);
		expect(message.text).toContain('on October 1, 2026 at 00:00 UTC.');
		expect(message.text).toContain('Account > Sign-in & security');
		expect(message.text).toContain('"Forgot password?"');
		expect(message.text).toContain('support@trooptotask.org');
		expect(`${message.text}${message.html}`).not.toMatch(/https?:|href=|198\.51\.100\.1/);
	});

	it('sends nothing when the passkey was not added', async () => {
		const refused = account();
		expect((await refused.call(add, { ticket: 'not-a-ticket', credential: attestation })).status).toBe(409);
		const failed = account();
		failed.passkey.verifyRegistration.mockResolvedValue({ data: null, error: { status: 422 } });
		expect((await addPasskey(failed)).status).toBe(400);
		expect(mail).not.toHaveBeenCalled();
	});

	it('reports success when the mail provider refuses, and logs it without the address', async () => {
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		mail.mockResolvedValue({ ok: false, status: 503 });
		expect((await addPasskey(account())).status).toBe(201);
		await Promise.all(afterResponse);
		expect(log.mock.calls).toEqual([['[auth-email] Resend rejected email with status:', 503]]);
		log.mockRestore();
	});

	it('answers without waiting for a hung mail provider, then gives up on it', async () => {
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		const deadline = new AbortController();
		const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
		mail.mockImplementation(
			(_url, { signal }: RequestInit) =>
				new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason)))
		);
		expect((await addPasskey(account())).status).toBe(201);
		expect(timeout).toHaveBeenCalledWith(10_000);
		deadline.abort();
		await Promise.all(afterResponse);
		expect(log.mock.calls).toEqual([['[auth-email] Resend delivery failed']]);
		timeout.mockRestore();
		log.mockRestore();
	});
});
