import { describe, expect, it, vi } from 'vitest';
import { createTestAuditPort } from '$lib/audit/inMemoryAuditPort.test-support';
import { createTestAuthContext } from '$lib/server/adapters/testContext.test-support';
import {
	DELETION_REQUEST_STATUSES,
	type DeletionRequestResourceType,
	type DeletionRequestStatus
} from '$features/deletion-requests/contracts';
import type { ApprovedDeletionEffects } from '$features/deletion-requests/contracts.server';
import { createSupabaseDeletionRequestStore } from '$features/deletion-requests/deletionRequestProvider.server';
import {
	deletionRequestTestProvider,
	savedRequest
} from '$features/deletion-requests/deletionRequests.test-support.server';
import { approveDeletionRequest, denyDeletionRequest } from '$features/deletion-requests/reviewDeletionRequest.server';
import { cancelDeletionRequest } from '$features/deletion-requests/cancelDeletionRequest.server';

const REQUEST_ID = '00000000-0000-4000-8000-0000000000d1';
const EFFECT_FOR: Record<DeletionRequestResourceType, keyof ApprovedDeletionEffects> = {
	personnel: 'approvePersonnelArchive',
	counseling_record: 'approveCounseling',
	training_type: 'approveTrainingType',
	personnel_training: 'approveTrainingRecord',
	rating_scheme_entry: 'approveRatingEntry'
};
const RESOURCE_TYPES = Object.keys(EFFECT_FOR) as DeletionRequestResourceType[];
type ReviewEvent = { kind: 'approve' | 'deny' | 'cancel'; resourceType: DeletionRequestResourceType };
const EVENTS: ReviewEvent[] = RESOURCE_TYPES.flatMap((resourceType) =>
	(['approve', 'deny', 'cancel'] as const).map((kind) => ({ kind, resourceType }))
);

function harness(status: DeletionRequestStatus, resourceType: DeletionRequestResourceType) {
	const auth = createTestAuthContext({ role: 'owner' });
	const provider = deletionRequestTestProvider([
		savedRequest(REQUEST_ID, {
			organization_id: auth.orgId,
			requested_by: auth.userId,
			resource_type: resourceType,
			status
		})
	]);
	const effects = {
		approvePersonnelArchive: vi.fn(async () => undefined),
		approveTrainingType: vi.fn(async () => undefined),
		approveTrainingRecord: vi.fn(async () => undefined),
		approveRatingEntry: vi.fn(async () => undefined),
		approveCounseling: vi.fn(async () => ({ fileCleanup: 'complete' as const }))
	};
	const cancelPendingRequest = vi.fn(async () => undefined);
	const notifyUser = vi.fn(async () => undefined);
	const audit = createTestAuditPort();
	const store = createSupabaseDeletionRequestStore(provider.client as never);
	const ctx = { auth, audit, store, notifications: { notifyUser }, cancellation: { cancelPendingRequest } };
	const run = (event: ReviewEvent['kind']) =>
		event === 'approve'
			? approveDeletionRequest(ctx, REQUEST_ID, effects)
			: event === 'deny'
				? denyDeletionRequest(ctx, REQUEST_ID, 'Keep it')
				: cancelDeletionRequest(ctx, REQUEST_ID);
	return { provider, effects, cancelPendingRequest, notifyUser, audit, run };
}

describe('deletion request invariants', () => {
	it('PROVEN by exhaustion: only a pending request accepts approve, deny or cancel, for every status, event and resource type', async () => {
		for (const status of DELETION_REQUEST_STATUSES) {
			for (const event of EVENTS) {
				const { provider, effects, cancelPendingRequest, notifyUser, audit, run } = harness(status, event.resourceType);
				const label = `${status} + ${event.kind} ${event.resourceType}`;
				const effectCalls = () => Object.values(effects).reduce((sum, effect) => sum + effect.mock.calls.length, 0);

				if (status !== 'pending') {
					await expect(run(event.kind), label).rejects.toMatchObject({ status: 404 });
					expect(effectCalls(), label).toBe(0);
					expect(cancelPendingRequest, label).not.toHaveBeenCalled();
					expect(notifyUser, label).not.toHaveBeenCalled();
					expect(audit.events, label).toEqual([]);
					expect(provider.state.rows[0].status, label).toBe(status);
					continue;
				}

				await run(event.kind);
				if (event.kind === 'approve') {
					expect(effects[EFFECT_FOR[event.resourceType]], label).toHaveBeenCalledTimes(1);
					expect(effectCalls(), label).toBe(1);
				}
				if (event.kind === 'deny') expect(provider.state.rows[0].status, label).toBe('denied');
				if (event.kind === 'cancel') expect(cancelPendingRequest, label).toHaveBeenCalledTimes(1);
				if (event.kind !== 'approve') expect(effectCalls(), label).toBe(0);
			}
		}
	});

	it('PROVEN by exhaustion: after a deny, every further approve, deny or cancel is refused for every resource type', async () => {
		for (const resourceType of RESOURCE_TYPES) {
			const { provider, run } = harness('pending', resourceType);
			await run('deny');
			expect(provider.state.rows[0].status).toBe('denied');
			for (const event of ['approve', 'deny', 'cancel'] as const) {
				await expect(run(event), `${resourceType} denied then ${event}`).rejects.toMatchObject({ status: 404 });
			}
		}
	});
});
