import { describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { createSupabasePersonnelLifecycleCommands } from './personnelLifecycleCommands.server';

function lifecycleRpc(reply: () => Response) {
	const calls: Array<{ path: string; body: unknown }> = [];
	const client = createClient('http://127.0.0.1:9', 'synthetic-key', {
		auth: { persistSession: false, autoRefreshToken: false },
		global: {
			fetch: async (input, init) => {
				const request = new Request(input, init);
				calls.push({ path: new URL(request.url).pathname, body: await request.json() });
				return reply();
			}
		}
	});
	return { calls, commands: createSupabasePersonnelLifecycleCommands(client, 'org-a') };
}

const archivedAt = '2026-10-01T12:00:00.000Z';

describe('Personnel lifecycle commands', () => {
	it.each([
		['an archive count for fewer People', 'archive', 1, 'Personnel archive was not acknowledged'],
		['an archive without a count', 'archive', null, 'Personnel archive was not acknowledged'],
		['a restore without a result', 'restore', null, 'Personnel restore was not acknowledged'],
		['a restore with a non-boolean result', 'restore', 'true', 'Personnel restore was not acknowledged'],
		['an unapproved request', 'approve', false, 'Personnel archive approval was not acknowledged'],
		['an approval without a result', 'approve', null, 'Personnel archive approval was not acknowledged']
	] as const)('rejects %s without retrying', async (_case, command, reply, message) => {
		const { calls, commands } = lifecycleRpc(() => Response.json(reply));
		const run = {
			archive: () => commands.archive(['p-1', 'p-2'], archivedAt),
			restore: () => commands.restore('p-1'),
			approve: () => commands.approveArchiveRequest('request-1', 'p-1', archivedAt)
		}[command];
		await expect(run()).rejects.toThrow(message);
		expect(calls).toHaveLength(1);
	});

	it.each([
		['P0002', 'Pending deletion request not found', { status: 404 }],
		['42501', 'Archiving or restoring Personnel requires configure access', { status: 403 }]
	])('maps rejected command %s to a request failure without retrying', async (code, message, expected) => {
		const { calls, commands } = lifecycleRpc(() => Response.json({ code, message }, { status: 400 }));
		await expect(commands.archive(['p-1'], archivedAt)).rejects.toMatchObject({ ...expected, message });
		expect(calls).toHaveLength(1);
	});

	it('propagates any other rejected command without retrying', async () => {
		const { calls, commands } = lifecycleRpc(() =>
			Response.json({ code: '40P01', message: 'deadlock detected' }, { status: 500 })
		);
		await expect(commands.restore('p-1')).rejects.toThrow('deadlock detected');
		expect(calls).toHaveLength(1);
	});
});
