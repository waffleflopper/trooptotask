import { describe, expect, it } from 'vitest';
import { describeAuditEvent, type AuditEventRecord } from './auditSentences';

const event = (overrides: Partial<AuditEventRecord> = {}): AuditEventRecord => ({
	id: 'event-1',
	timestamp: '2026-10-22T12:00:00.000Z',
	action: 'suspend_user',
	severity: 'critical',
	userId: '3f2a91c4-0000-4000-8000-000000000001',
	orgId: null,
	orgName: null,
	resourceType: 'user',
	resourceId: '9d8e7f60-0000-4000-8000-000000000002',
	ipAddress: null,
	details: null,
	...overrides
});

describe('describeAuditEvent', () => {
	it('lays nested details out as labeled fields and drops redacted values', () => {
		const described = describeAuditEvent(
			event({
				details: {
					fromUserId: 'user-a',
					rateLimit: { limit: 5, windowSeconds: 900 },
					sensitiveAction: '[redacted]',
					redacted_fields: ['sensitiveAction']
				}
			})
		);

		expect(described.fields.slice(3)).toEqual([
			{ label: 'Previous owner ID', value: 'user-a' },
			{ label: 'Rate limit · Limit', value: '5' },
			{ label: 'Rate limit · Window seconds', value: '900' }
		]);
	});
});

it('shows only the private read-time Organization reason, never an Organization audit detail reason', () => {
	const suspended = event({
		action: 'suspend_org',
		resourceType: 'organization',
		resourceId: 'org-1',
		orgId: 'org-1',
		orgName: 'Alpha Company',
		details: { reason: 'Shared audit detail' }
	});
	expect(
		describeAuditEvent({ ...suspended, currentOrganizationSuspensionReason: 'Confirm unit ownership' }).secondary
	).toBe('Reason: Confirm unit ownership');
	expect(describeAuditEvent(suspended).secondary).toBeNull();
});

it('tells an unfinished two-factor reset apart from a completed one', () => {
	const reset = event({
		action: 'admin.user.mfa_reset',
		severity: 'warning',
		details: { targetEmail: 'a@example.mil' }
	});
	expect(describeAuditEvent(reset).sentence).toContain('reset two-factor for');
	expect(describeAuditEvent({ ...reset, details: { completed: false } }).sentence).toContain('did not finish');
});
