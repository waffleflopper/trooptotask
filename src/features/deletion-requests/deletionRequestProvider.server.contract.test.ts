import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { disposableSupabase, must, type DisposableSupabase } from '$lib/access/test-support/disposableSupabase.server';
import {
	createSupabaseDeletionRequestStore,
	createSupabaseDeletionRequestSubmission
} from './deletionRequestProvider.server';

let db: DisposableSupabase;

beforeAll(() => {
	db = disposableSupabase();
});

describe('deletion request submission against the database', () => {
	it('acknowledges the saved row the command returns, then reports the pending duplicate', async () => {
		const orgId = await db.createOrganization();
		const member = await db.signInMember(orgId, { lane: 'personnel', level: 'view' });
		const { user } = await must(member.auth.getUser());
		const submissions = createSupabaseDeletionRequestSubmission(() => db.service);
		const input = {
			requestedBy: user.id,
			requesterEmail: user.email ?? '',
			resourceType: 'personnel',
			resourceId: randomUUID(),
			description: 'SGT Contract',
			resourceUrl: null
		};

		const created = await submissions.submitPending(orgId, input);

		const listed = await createSupabaseDeletionRequestStore(db.service).listRequests(orgId, {});
		expect(listed).toEqual([
			{
				id: expect.any(String),
				organization_id: orgId,
				requested_by: user.id,
				requested_by_email: user.email,
				resource_type: 'personnel',
				resource_id: input.resourceId,
				resource_description: 'SGT Contract',
				resource_url: null,
				status: 'pending',
				reviewed_by: null,
				reviewed_at: null,
				denial_reason: null,
				created_at: expect.any(String)
			}
		]);
		expect(created).toEqual({ outcome: 'created', request: listed[0] });
		await expect(submissions.submitPending(orgId, input)).resolves.toEqual({ outcome: 'duplicate' });
	});
});
