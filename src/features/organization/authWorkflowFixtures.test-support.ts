import type { TargetMemberAccessCommand } from '$lib/access/memberAccessCommands';
import type {
	OrganizationInvitationEmailOutboxRecord,
	OrganizationInvitationEmailOutboxStore
} from './invitationDelivery.server';
import type {
	OrganizationInvitationRateLimitAction,
	OrganizationInvitationRateLimiter
} from './invitationRateLimit.server';
export { AUTH_WORKFLOW_NOW } from '$lib/test-support/authWorkflowFixtures';

export function memberAccessFixture(overrides: Partial<TargetMemberAccessCommand> = {}): TargetMemberAccessCommand {
	return {
		memberPreset: 'editor',
		capabilityOverrides: {},
		scopeSet: { kind: 'organization' },
		...overrides
	};
}

export function organizationInvitationEmailOutboxRecordFixture(
	input: { organizationId: string; invitationId: string; recipient: string; createdAt: Date },
	overrides: Partial<OrganizationInvitationEmailOutboxRecord> = {}
): OrganizationInvitationEmailOutboxRecord {
	return {
		id: 'outbox-1',
		organizationId: input.organizationId,
		invitationId: input.invitationId,
		recipient: input.recipient,
		status: 'pending',
		attemptCount: 0,
		lastError: null,
		createdAt: input.createdAt,
		updatedAt: input.createdAt,
		sentAt: null,
		...overrides
	};
}

export function createOrganizationInvitationEmailOutboxStore() {
	const records: OrganizationInvitationEmailOutboxRecord[] = [];
	const store: OrganizationInvitationEmailOutboxStore & { records: OrganizationInvitationEmailOutboxRecord[] } = {
		records,
		async insertInvitationEmailDelivery(input) {
			const record = organizationInvitationEmailOutboxRecordFixture(input, { id: `outbox-${records.length + 1}` });
			records.push(record);
			return record;
		},
		async markInvitationEmailDeliverySent(id, sentAt) {
			const record = findOutboxRecord(records, id);
			record.status = 'sent';
			record.attemptCount += 1;
			record.lastError = null;
			record.updatedAt = sentAt;
			record.sentAt = sentAt;
			return record;
		},
		async markInvitationEmailDeliveryFailed(id, failedAt, lastError, status = 'failed') {
			const record = findOutboxRecord(records, id);
			record.status = status;
			record.attemptCount += 1;
			record.lastError = lastError;
			record.updatedAt = failedAt;
			record.sentAt = status === 'sent_recording_failed' ? failedAt : null;
			return record;
		}
	};
	return store;
}

export function createFakeOrganizationInvitationDeliveryPort(
	status: 'sent' | 'failed' | 'sent_recording_failed' = 'sent'
) {
	const deliveries: unknown[] = [];
	return {
		deliveries,
		async sendInvitationEmail(input: unknown) {
			deliveries.push(input);
			return status === 'sent'
				? { status: 'sent' as const, outbox: { id: 'outbox-1' } }
				: { status, outbox: { id: 'outbox-1' }, error: 'mail provider unavailable' };
		}
	};
}

export function createFakeOrganizationInvitationRateLimiter(
	decision: { limited: boolean; retryAfterMs?: number; action?: OrganizationInvitationRateLimitAction } = {
		limited: false
	}
): OrganizationInvitationRateLimiter & { checks: unknown[] } {
	const checks: unknown[] = [];
	return {
		checks,
		async check(input) {
			checks.push(input);
			const action = decision.action ?? input.action;
			const durableDecision = decision.limited
				? {
						limited: true as const,
						namespace: `organization-invitation-${action}-recipient`,
						dimensions: ['recipient'],
						limitedDimensions: ['recipient'],
						windowMs: 900_000,
						maxRequests: 3,
						retryAfterMs: decision.retryAfterMs ?? 90_000
					}
				: {
						limited: false as const,
						namespace: `organization-invitation-${action}-recipient`,
						dimensions: ['recipient'],
						limitedDimensions: [],
						windowMs: 900_000,
						maxRequests: 3
					};
			return {
				limited: decision.limited,
				retryAfterMs: decision.retryAfterMs,
				action,
				checks: [durableDecision]
			};
		}
	};
}

function findOutboxRecord<T extends { id: string }>(records: T[], id: string): T {
	const record = records.find((item) => item.id === id);
	if (!record) throw new Error('missing outbox');
	return record;
}
