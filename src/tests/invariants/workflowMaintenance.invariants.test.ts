import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { addDays, fromDayNumber, toDayNumber } from '$lib/utils/dayNumber';
import { cleanupArchivedRecords } from '$features/scheduled-maintenance/index.server';
import { createSupabaseNotificationDelivery } from '$features/notifications/index.server';
import type { NotificationPayload } from '$features/notifications/contracts';

const FAMILY_COUNT = 7;
const DEFAULT_RETENTION_MONTHS = 36;
const INVALID_RETENTION = [null, undefined, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1, 0];
const monthIndex = (iso: string) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1;

type Ports = Parameters<typeof cleanupArchivedRecords>[0];

function recordingPorts(deleted: (family: string, orgId: string) => number) {
	const cutoffs: Array<{ family: string; orgId: string; cutoff: string }> = [];
	const family =
		(name: string) =>
		async (orgId: string, cutoff: string): Promise<number> => {
			cutoffs.push({ family: name, orgId, cutoff });
			return deleted(name, orgId);
		};
	const notifyAdmins = vi.fn(
		async (_orgId: string, _exclude: string | null, _payload: NotificationPayload) => undefined
	);
	const drainRetiredFiles = vi.fn(async () => ({ removed: 0, failed: 0, limitReached: false }));
	const ports = {
		artifacts: {
			deleteExpiredFollowUps: family('follow-ups'),
			deleteExpiredCounselingRecords: family('counseling'),
			deleteExpiredDocuments: family('documents'),
			deleteExpiredLeaderNotes: family('leader-notes')
		},
		personnel: { deleteExpired: family('personnel') },
		criticalTasks: { deleteExpired: family('critical-tasks') },
		assignmentTypes: { deleteExpired: family('assignment-types') },
		files: { drainRetiredFiles },
		notifications: { notifyAdmins }
	} as unknown as Ports;
	return { ports, cutoffs, notifyAdmins, drainRetiredFiles };
}

function adminClient() {
	const inserted: Array<Record<string, unknown>> = [];
	const client = {
		from: (table: string) => ({
			insert: async (rows: Array<Record<string, unknown>>) => {
				expect(table).toBe('notifications');
				inserted.push(...rows);
				return { error: null };
			}
		})
	};
	return { client: client as never, inserted };
}

describe('scheduled maintenance and notification invariants', () => {
	it('PROVEN by exhaustion: every 2024-2025 run hands each deletion family the cutoff exactly the configured 1-120 months back, and invalid settings fall back to 36', async () => {
		const configs = [
			...INVALID_RETENTION.map((retentionMonths, index) => ({ id: `invalid-${index}`, retentionMonths })),
			{ id: 'fraction', retentionMonths: 0.5 },
			...Array.from({ length: 120 }, (_, index) => ({ id: `months-${index + 1}`, retentionMonths: index + 1 }))
		];
		const expectedMonths = new Map<string, number>(
			configs.map((config) => [
				config.id,
				config.id.startsWith('months-')
					? (config.retentionMonths as number)
					: config.id === 'fraction'
						? 1
						: DEFAULT_RETENTION_MONTHS
			])
		);
		for (let day = toDayNumber('2024-01-01'); day <= toDayNumber('2025-12-31'); day++) {
			const nowKey = fromDayNumber(day);
			const now = new Date(`${nowKey}T05:00:00.000Z`);
			const { ports, cutoffs } = recordingPorts(() => 0);
			await cleanupArchivedRecords(ports, configs, { now });
			if (cutoffs.length !== configs.length * FAMILY_COUNT) expect.fail(`${nowKey}: ${cutoffs.length} family calls`);
			for (const { orgId, cutoff } of cutoffs) {
				const months = expectedMonths.get(orgId)!;
				const cutoffDay = cutoff.slice(8, 10);
				const clamped = cutoffDay < nowKey.slice(8) && addDays(cutoff.slice(0, 10), 1).slice(8) === '01';
				if (
					monthIndex(nowKey) - monthIndex(cutoff) !== months ||
					!(cutoffDay === nowKey.slice(8) || clamped) ||
					cutoff.slice(10) !== 'T05:00:00.000Z'
				) {
					expect.fail(`${nowKey} org ${orgId} (${months} months) -> cutoff ${cutoff}`);
				}
			}
		}
	});

	it('each run notifies every affected organization exactly once with its own total and tallies every deletion', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.uniqueArray(fc.integer({ min: 0, max: 20 }), { maxLength: 6 }),
				fc.array(fc.constantFrom<number>(0, 0, 0, 0, 0, 0, 1, 3), {
					minLength: 6 * FAMILY_COUNT,
					maxLength: 6 * FAMILY_COUNT
				}),
				async (orgNumbers, counts) => {
					const orgs = orgNumbers.map((number) => ({ id: `org-${number}`, retentionMonths: 12 }));
					const families: string[] = [];
					const deleted = (family: string, orgId: string) => {
						if (!families.includes(family)) families.push(family);
						return counts[orgs.findIndex((org) => org.id === orgId) * FAMILY_COUNT + families.indexOf(family)];
					};
					const { ports, notifyAdmins, drainRetiredFiles } = recordingPorts(deleted);
					const result = await cleanupArchivedRecords(ports, orgs, { now: new Date('2026-06-15T05:00:00Z') });

					const perOrg = orgs.map((_, index) =>
						counts.slice(index * FAMILY_COUNT, (index + 1) * FAMILY_COUNT).reduce((sum, count) => sum + count, 0)
					);
					const affected = orgs.filter((_, index) => perOrg[index] > 0).map((org) => org.id);
					expect(notifyAdmins.mock.calls.map(([orgId]) => orgId)).toEqual(affected);
					for (const [orgId, excluded, payload] of notifyAdmins.mock.calls) {
						expect(excluded).toBeNull();
						expect(
							payload.message.startsWith(`${perOrg[orgs.findIndex((org) => org.id === orgId)]} archived record`)
						).toBe(true);
					}
					expect(result.orgsAffected).toBe(affected.length);
					expect(result.deletedCount).toBe(perOrg.reduce((sum, count) => sum + count, 0));
					expect(drainRetiredFiles).toHaveBeenCalledTimes(1);
				}
			)
		);
	});

	it('retired files are drained exactly once even when a cleanup family fails', async () => {
		await fc.assert(
			fc.asyncProperty(fc.integer({ min: 0, max: 2 * FAMILY_COUNT - 1 }), async (failingCall) => {
				let call = 0;
				const { ports, drainRetiredFiles } = recordingPorts(() => {
					if (call++ === failingCall) throw new Error('family failed');
					return 1;
				});
				await expect(
					cleanupArchivedRecords(
						ports,
						[
							{ id: 'org-a', retentionMonths: 12 },
							{ id: 'org-b', retentionMonths: 12 }
						],
						{ now: new Date('2026-06-15T05:00:00Z') }
					)
				).rejects.toThrow('family failed');
				expect(drainRetiredFiles).toHaveBeenCalledTimes(1);
			})
		);
	});

	it('an admin notification reaches each administrator once and never the member who caused it', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.uniqueArray(fc.constantFrom('u1', 'u2', 'u3', 'u4', 'u5'), { maxLength: 5 }),
				fc.option(fc.constantFrom('u1', 'u2', 'u6'), { nil: null }),
				async (admins, actor) => {
					const { client, inserted } = adminClient();
					const delivery = createSupabaseNotificationDelivery({
						getAdminClient: () => client,
						resolveAdministratorRecipients: async () => ({ userIds: admins, errorMessage: null }),
						failureMode: 'required'
					});
					await delivery.notifyAdmins('org', actor, { type: 'deletion_request_pending', title: 't', message: 'm' });
					expect(inserted.map((row) => row.user_id)).toEqual(admins.filter((id) => id !== actor));
					expect(inserted.every((row) => row.organization_id === 'org' && row.link === null)).toBe(true);
				}
			)
		);
	});
});
