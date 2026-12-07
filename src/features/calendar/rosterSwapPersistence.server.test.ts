import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '$lib/server/database';
import { createSupabaseRosterSwapPersistence } from './rosterSwapPersistence.server';

const persistenceRefusing = (error: { code: string; message: string }) =>
	createSupabaseRosterSwapPersistence(
		{ rpc: vi.fn().mockResolvedValue({ data: null, error }) } as unknown as SupabaseClient,
		'org-a'
	);

const commands = {
	swap: (persistence: ReturnType<typeof persistenceRefusing>) =>
		persistence.swap({
			assignmentTypeId: 'type-a',
			today: '2026-09-22',
			days: [
				{ date: '2026-09-23', was: 'person-a' },
				{ date: '2026-09-30', was: 'person-b' }
			]
		}),
	undo: (persistence: ReturnType<typeof persistenceRefusing>) =>
		persistence.undo({ today: '2026-09-22', swapId: 'swap-a' })
};

describe.each(['swap', 'undo'] as const)('duty %s that races a deletion', (command) => {
	it('says the person was removed instead of failing', async () => {
		const persistence = persistenceRefusing({
			code: '23503',
			message: 'The assignee of a daily assignment must be a Person or Group of its Organization'
		});
		await expect(commands[command](persistence)).rejects.toMatchObject({
			status: 409,
			message: 'That person or group was removed. Refresh the Calendar and try again.'
		});
	});

	it('asks the member to try again after a deadlock', async () => {
		const persistence = persistenceRefusing({ code: '40P01', message: 'deadlock detected' });
		await expect(commands[command](persistence)).rejects.toMatchObject({
			status: 409,
			message: 'Another change to the Calendar happened at the same time. Try again.'
		});
	});
});
