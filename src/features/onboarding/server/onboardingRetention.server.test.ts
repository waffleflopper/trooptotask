import { describe, it, expect, vi } from 'vitest';
import { cleanupExpiredOnboardings } from './onboardingRetention.server';
import type { NotificationDeliveryPort } from '$features/notifications/contracts';
import type { OnboardingRetentionStore } from './onboardingRetentionPorts.server';

type Status = 'completed' | 'cancelled';

/** Which packets are expired, and how many a delete removes, is Postgres's call: the tests name both outright. */
function buildPorts(expired: Partial<Record<string, Partial<Record<Status, string[]>>>> = {}) {
	const listExpired = vi.fn<OnboardingRetentionStore['listExpired']>(async (orgId, status) =>
		(expired[orgId]?.[status] ?? []).map((id) => ({ id }))
	);
	const deleteExpiredBatch = vi.fn<OnboardingRetentionStore['deleteExpiredBatch']>(
		async (_orgId, _status, ids) => ids.length
	);
	return {
		store: { listExpired, deleteExpiredBatch },
		notifications: { notifyAdmins: vi.fn<NotificationDeliveryPort['notifyAdmins']>().mockResolvedValue(undefined) }
	};
}

const org1Config = { id: 'org-1', retentionMonths: 12 };
const org2Config = { id: 'org-2', retentionMonths: 6 };

describe('cleanupExpiredOnboardings', () => {
	it('leaves the notification unsent when the parent deletion fails', async () => {
		const ports = buildPorts({ 'org-1': { completed: ['ob-fault'] } });
		ports.store.deleteExpiredBatch.mockRejectedValue(new Error('parent delete unavailable'));

		await expect(cleanupExpiredOnboardings(ports, [org1Config])).rejects.toThrow('parent delete unavailable');
		expect(ports.notifications.notifyAdmins).not.toHaveBeenCalled();
	});

	it('reports actual deletion counts, excluding candidates retained by the persistence guard', async () => {
		const ports = buildPorts({ 'org-1': { completed: ['ob-delete', 'ob-keep'] } });
		ports.store.deleteExpiredBatch.mockResolvedValue(1);

		const result = await cleanupExpiredOnboardings(ports, [org1Config]);

		expect(result).toEqual({ deletedCount: 1, orgsAffected: 1 });
		expect(ports.notifications.notifyAdmins).toHaveBeenCalledWith(
			'org-1',
			null,
			expect.objectContaining({ message: '1 onboarding record auto-deleted after retention period' })
		);
	});

	it('deletes the expired completed and cancelled packets of an Organization and tells its admins', async () => {
		const ports = buildPorts({ 'org-1': { completed: ['ob-completed'], cancelled: ['ob-cancelled'] } });

		const result = await cleanupExpiredOnboardings(ports, [org1Config]);

		expect(result).toEqual({ deletedCount: 2, orgsAffected: 1 });
		expect(ports.store.deleteExpiredBatch.mock.calls.map(([orgId, status, ids]) => [orgId, status, ids])).toEqual([
			['org-1', 'completed', ['ob-completed']],
			['org-1', 'cancelled', ['ob-cancelled']]
		]);
		const listedCutoff = ports.store.listExpired.mock.calls[0][2];
		expect(ports.store.deleteExpiredBatch.mock.calls.map(([, , , cutoff]) => cutoff)).toEqual([
			listedCutoff,
			listedCutoff
		]);
		expect(ports.notifications.notifyAdmins).toHaveBeenCalledWith(
			'org-1',
			null,
			expect.objectContaining({ type: 'onboarding_auto_deleted' })
		);
	});

	it('says nothing when nothing expired', async () => {
		const ports = buildPorts();

		await expect(cleanupExpiredOnboardings(ports, [org1Config])).resolves.toEqual({ deletedCount: 0, orgsAffected: 0 });
		expect(ports.store.deleteExpiredBatch).not.toHaveBeenCalled();
		expect(ports.notifications.notifyAdmins).not.toHaveBeenCalled();
	});

	it('deletes a large expired backlog in batches of at most 100', async () => {
		const ids = Array.from({ length: 205 }, (_, index) => `ob-expired-${index}`);
		const ports = buildPorts({ 'org-1': { completed: ids } });

		const result = await cleanupExpiredOnboardings(ports, [org1Config]);

		expect(result).toEqual({ deletedCount: 205, orgsAffected: 1 });
		expect(ports.store.deleteExpiredBatch.mock.calls.map(([, , batch]) => batch.length)).toEqual([100, 100, 5]);
		expect(ports.store.deleteExpiredBatch.mock.calls.flatMap(([, , batch]) => batch)).toEqual(ids);
	});

	it('asks for packets expired before a UTC month-end clamped cutoff', async () => {
		vi.useFakeTimers();
		try {
			vi.setSystemTime(new Date('2026-03-31T12:00:00.000Z'));
			const oneMonth = buildPorts();
			await cleanupExpiredOnboardings(oneMonth, [{ id: 'org-1', retentionMonths: 1 }]);
			expect(oneMonth.store.listExpired).toHaveBeenCalledWith('org-1', 'completed', '2026-02-28T12:00:00.000Z');

			const twoMonths = buildPorts();
			await cleanupExpiredOnboardings(twoMonths, [{ id: 'org-1', retentionMonths: 2 }]);
			expect(twoMonths.store.listExpired).toHaveBeenCalledWith('org-1', 'completed', '2026-01-31T12:00:00.000Z');

			vi.setSystemTime(new Date('2024-03-31T12:00:00.000Z'));
			const leap = buildPorts();
			await cleanupExpiredOnboardings(leap, [{ id: 'org-1', retentionMonths: 1 }]);
			expect(leap.store.listExpired).toHaveBeenCalledWith('org-1', 'completed', '2024-02-29T12:00:00.000Z');
		} finally {
			vi.useRealTimers();
		}
	});

	it('respects per-org retention settings', async () => {
		vi.useFakeTimers();
		try {
			vi.setSystemTime(new Date('2026-12-15T12:00:00.000Z'));
			const ports = buildPorts();

			await cleanupExpiredOnboardings(ports, [org1Config, org2Config]);

			expect(ports.store.listExpired).toHaveBeenCalledWith('org-1', 'completed', '2025-12-15T12:00:00.000Z');
			expect(ports.store.listExpired).toHaveBeenCalledWith('org-2', 'completed', '2026-06-15T12:00:00.000Z');
			expect(ports.store.listExpired).toHaveBeenCalledWith('org-2', 'cancelled', '2026-06-15T12:00:00.000Z');
		} finally {
			vi.useRealTimers();
		}
	});

	it('defaults missing archive_retention_months to 36 months inside the use case', async () => {
		vi.useFakeTimers();
		try {
			vi.setSystemTime(new Date('2026-05-30T12:00:00.000Z'));
			const ports = buildPorts();

			await cleanupExpiredOnboardings(ports, [{ id: 'org-1', retentionMonths: null }]);

			expect(ports.store.listExpired).toHaveBeenCalledWith('org-1', 'completed', '2023-05-30T12:00:00.000Z');
		} finally {
			vi.useRealTimers();
		}
	});

	it('fails when required notification delivery fails after cleanup, without claiming a rollback or processing the next Organization', async () => {
		const ports = buildPorts({ 'org-1': { completed: ['org-1-expired'] }, 'org-2': { completed: ['org-2-expired'] } });
		ports.notifications.notifyAdmins.mockRejectedValue(new Error('notification insert unavailable'));

		await expect(cleanupExpiredOnboardings(ports, [org1Config, org2Config])).rejects.toThrow(
			'notification insert unavailable'
		);

		expect(ports.store.deleteExpiredBatch).toHaveBeenCalledTimes(1);
		expect(ports.store.deleteExpiredBatch).toHaveBeenCalledWith(
			'org-1',
			'completed',
			['org-1-expired'],
			expect.any(String)
		);
	});
});
