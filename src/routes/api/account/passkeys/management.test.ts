import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readIdentityPasskeys } from '$features/identity/index.server';
import { passwordSessionToken } from '$features/identity/test-support/passwordSession';
import { POST as add } from './+server';
import { DELETE as remove, PATCH as rename } from './[id]/+server';
import { POST as start } from './options/+server';

const { audit, limit, passwordProof } = vi.hoisted(() => ({ audit: vi.fn(), limit: vi.fn(), passwordProof: vi.fn() }));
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

beforeEach(() => {
	vi.resetAllMocks();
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
