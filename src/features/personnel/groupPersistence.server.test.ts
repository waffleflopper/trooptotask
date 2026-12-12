import { createClient } from '@supabase/supabase-js';
import { describe, it, expect } from 'vitest';
import { personnelProvider } from './test-support/personnelProvider';
import { createSupabaseGroupPersistence } from './groupPersistence.server';
const ORGANIZATION = { kind: 'organization' } as const;
describe('ordinary Group persistence', () => {
	it('propagates later-page and mutation failure without publishing partial success', async () => {
		const { client, state } = personnelProvider({
			groups: Array.from({ length: 1001 }, (_, i) => ({
				id: `group-${i}`,
				name: 'Group',
				sort_order: 0,
				organization_id: 'org-a'
			}))
		});
		const port = createSupabaseGroupPersistence(client, 'org-a', ORGANIZATION);
		state.failure = (op) =>
			op.offset === 1000 || op.method === 'POST' ? { code: '42501', message: 'Groups unavailable', status: 403 } : null;
		await expect(port.listCatalog()).rejects.toThrow('Groups unavailable');
		await expect(port.create({ name: 'New' })).rejects.toThrow('Groups unavailable');
		expect(state.rows.groups).toHaveLength(1001);
	});
});

describe('Group editor commands', () => {
	it.each([
		['42501', 403],
		['P0002', 404],
		['23505', 409]
	])('answers a rolled back %s as a %i without forwarding the database message', async (code, status) => {
		const { port } = groupRpc(() =>
			Response.json({ code, message: 'synthetic database message', details: null, hint: null }, { status: 500 })
		);
		for (const command of [
			() => port.rename('alpha', 'Weapons'),
			() => port.setOrder(['alpha'], ['alpha']),
			() => port.deleteWithReassignment('alpha', 'bravo'),
			() => port.move('alpha', 'bravo')
		]) {
			const failure = await command().then(
				() => undefined,
				(error: unknown) => error
			);
			expect(failure).toMatchObject({ name: 'RequestFailure', status });
			expect((failure as Error).message).not.toContain('synthetic database message');
		}
	});

	it('says a lost reply is unconfirmed and treats a rename of a vanished Group as 404', async () => {
		const lost = groupRpc(() => Promise.reject(new TypeError('fetch failed')));
		for (const command of [
			() => lost.port.rename('alpha', 'Weapons'),
			() => lost.port.setOrder(['alpha'], ['alpha']),
			() => lost.port.deleteWithReassignment('alpha', null),
			() => lost.port.move('alpha', null)
		]) {
			await expect(command()).rejects.toMatchObject({
				status: 503,
				message: "We couldn't confirm the Group change. Reload to see what saved.",
				publicMessage: true
			});
		}
		const vanished = groupRpc(() => Response.json([]));
		for (const command of [() => vanished.port.rename('alpha', 'Weapons'), () => vanished.port.move('alpha', null)]) {
			await expect(command()).rejects.toMatchObject({ status: 404, message: 'That Group is no longer available.' });
		}
	});
});

function groupRpc(reply: () => Response | Promise<Response>) {
	const client = createClient('http://127.0.0.1:9', 'synthetic-key', {
		auth: { persistSession: false, autoRefreshToken: false },
		global: { fetch: async () => reply() }
	});
	return { port: createSupabaseGroupPersistence(client, 'org-a', ORGANIZATION) };
}
