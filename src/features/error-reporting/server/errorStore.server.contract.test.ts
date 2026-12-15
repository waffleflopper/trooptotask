import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { disposableSupabase, must, type DisposableSupabase } from '$lib/access/test-support/disposableSupabase.server';
import { createSupabaseErrorGroupReader, createSupabaseErrorRecordingStore } from './errorStore.server';

let db: DisposableSupabase;

beforeAll(() => {
	db = disposableSupabase();
});

describe('platform error groups against the database', () => {
	it('lists a recorded group with numeric counts, its null fields and its linked report', async () => {
		const orgId = await db.createOrganization();
		const member = await db.signInMember(orgId, { lane: 'personnel', level: 'view' });
		const { user } = await must(member.auth.getUser());
		const name = `ContractError ${randomUUID()}`;
		const recorder = createSupabaseErrorRecordingStore(() => db.service);
		const occurrence = {
			fingerprint: randomUUID(),
			origin: 'server' as const,
			kind: 'server_exception' as const,
			name,
			code: null,
			message: 'Synthetic failure',
			routeId: null,
			method: null,
			httpStatus: null,
			organizationId: null
		};
		const reported = randomUUID();
		await recorder.record({ ...occurrence, reference: reported, userId: user.id });
		await recorder.record({ ...occurrence, reference: randomUUID(), userId: null });
		const report = await must(
			db.service
				.from('beta_feedback')
				.insert({ user_id: user.id, user_email: user.email ?? '', message: 'Saw an error', error_reference: reported })
				.select('id, category')
				.single()
		);

		const page = await createSupabaseErrorGroupReader(db.service).list({ status: 'open', limit: 1000, offset: 0 });

		expect(page.total).toBeGreaterThanOrEqual(1);
		expect(page.groups.find((group) => group.name === name)).toEqual({
			id: expect.any(String),
			origin: 'server',
			kind: 'server_exception',
			name,
			code: null,
			message: 'Synthetic failure',
			routeId: null,
			method: null,
			status: 'open',
			firstSeenAt: expect.any(String),
			lastSeenAt: expect.any(String),
			resolvedAt: null,
			occurrenceCount: 2,
			affectedUsers: 1,
			reports: [{ id: report.id, category: report.category, createdAt: expect.any(String) }]
		});
	});
});
