import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { disposableSupabase, must, type DisposableSupabase } from '$lib/access/test-support/disposableSupabase.server';
import type { TablesInsert } from '$lib/server/database.types';
import { cleanupExpiredOnboardings } from './onboardingRetention.server';
import { createSupabaseOnboardingRetentionSource } from './onboardingRetentionProvider.server';

type PacketRow = Partial<Omit<TablesInsert<'personnel_onboardings'>, 'organization_id' | 'personnel_id'>>;

const CUTOFF = '2025-10-01T12:00:00.000Z';

let db: DisposableSupabase;

beforeAll(() => {
	db = disposableSupabase();
});

async function retentionOrganization() {
	const orgId = await db.createOrganization();
	const { id: personnelId } = await must(
		db.service
			.from('personnel')
			.insert({
				organization_id: orgId,
				rank: 'SGT',
				first_name: 'Contract',
				last_name: 'Person',
				slug: `contract-${randomUUID()}`
			})
			.select('id')
			.single()
	);

	async function seedPackets(rows: PacketRow[]) {
		const saved = await must(
			db.service
				.from('personnel_onboardings')
				.insert(rows.map((row) => ({ ...row, organization_id: orgId, personnel_id: personnelId })))
				.select('id')
		);
		return saved.map(({ id }) => id);
	}

	return {
		orgId,
		seedPackets,
		async seedPacket(row: PacketRow) {
			return (await seedPackets([row]))[0];
		},
		async seedProgress(onboardingId: string) {
			const { id } = await must(
				db.service
					.from('onboarding_step_progress')
					.insert({ organization_id: orgId, onboarding_id: onboardingId, step_name: 'Tick', step_type: 'checkbox' })
					.select('id')
					.single()
			);
			return id;
		},
		async remaining(ids: string[]) {
			return (await must(db.service.from('personnel_onboardings').select('id').in('id', ids))).map((row) => row.id);
		},
		async progressOf(ids: string[]) {
			return (await must(db.service.from('onboarding_step_progress').select('id').in('id', ids))).map((row) => row.id);
		}
	};
}

const expired = { status: 'completed', completed_at: '2025-09-30' };
const cancelledExpired = { status: 'cancelled', cancelled_at: '2025-10-01T11:59:59.999Z' };

describe('Onboarding retention in Postgres', () => {
	it('lists the completed packets finished on a day before the cutoff day, by id, in its own Organization only', async () => {
		const org = await retentionOrganization();
		const other = await retentionOrganization();
		const source = createSupabaseOnboardingRetentionSource(db.service);
		const before = await org.seedPacket(expired);
		await org.seedPacket({ status: 'completed', completed_at: '2025-10-01' });
		await org.seedPacket({ status: 'completed', completed_at: '2025-10-02' });
		await org.seedPacket({ status: 'completed', completed_at: null });
		await org.seedPacket({ status: 'cancelled', cancelled_at: '2025-01-01T00:00:00Z' });
		await org.seedPacket({ status: 'in_progress', started_at: '2024-01-01' });
		await other.seedPacket(expired);

		expect(await source.listExpired(org.orgId, 'completed', CUTOFF)).toEqual([{ id: before }]);
	});

	it('lists the cancelled packets cancelled before the cutoff instant, strictly', async () => {
		const org = await retentionOrganization();
		const source = createSupabaseOnboardingRetentionSource(db.service);
		const before = await org.seedPacket(cancelledExpired);
		await org.seedPacket({ status: 'cancelled', cancelled_at: CUTOFF });
		await org.seedPacket({ status: 'cancelled', cancelled_at: '2025-10-01T12:00:00.001Z' });
		await org.seedPacket({ status: 'cancelled', cancelled_at: null });
		await org.seedPacket(expired);

		expect(await source.listExpired(org.orgId, 'cancelled', CUTOFF)).toEqual([{ id: before }]);
	});

	it('lists every expired packet past one page by id', async () => {
		const org = await retentionOrganization();
		const source = createSupabaseOnboardingRetentionSource(db.service);
		const ids = await org.seedPackets(Array.from({ length: 1001 }, () => expired));

		expect((await source.listExpired(org.orgId, 'completed', CUTOFF)).map((row) => row.id)).toEqual(ids.sort());
	});

	it('deletes only the listed packets that are still of the status, of the Organization and before the cutoff, with their steps', async () => {
		const org = await retentionOrganization();
		const other = await retentionOrganization();
		const source = createSupabaseOnboardingRetentionSource(db.service);
		const doomed = await org.seedPacket(expired);
		const reopened = await org.seedPacket({ status: 'in_progress', started_at: '2024-01-01' });
		const recent = await org.seedPacket({ status: 'completed', completed_at: '2025-10-02' });
		const onCutoffDay = await org.seedPacket({ status: 'completed', completed_at: '2025-10-01' });
		const cancelled = await org.seedPacket(cancelledExpired);
		const onCutoffInstant = await org.seedPacket({ status: 'cancelled', cancelled_at: CUTOFF });
		const unlisted = await org.seedPacket(expired);
		const foreign = await other.seedPacket(expired);
		const doomedStep = await org.seedProgress(doomed);
		const keptStep = await org.seedProgress(reopened);
		const batch = [doomed, reopened, recent, onCutoffDay, cancelled, onCutoffInstant, foreign];

		expect(await source.deleteExpiredBatch(org.orgId, 'completed', batch, CUTOFF)).toBe(1);

		expect((await org.remaining([...batch, unlisted])).sort()).toEqual(
			[reopened, recent, onCutoffDay, cancelled, onCutoffInstant, foreign, unlisted].sort()
		);
		expect(await org.progressOf([doomedStep, keptStep])).toEqual([keptStep]);
		expect(await source.deleteExpiredBatch(org.orgId, 'completed', batch, CUTOFF)).toBe(0);
		expect(await source.deleteExpiredBatch(org.orgId, 'cancelled', [cancelled, onCutoffInstant], CUTOFF)).toBe(1);
		expect(await org.remaining([cancelled, onCutoffInstant])).toEqual([onCutoffInstant]);
		expect(await source.deleteExpiredBatch(org.orgId, 'completed', [], CUTOFF)).toBe(0);
	});

	it('deletes nothing for a signed-in Organization admin, who may not delete a packet', async () => {
		const org = await retentionOrganization();
		const admin = await db.signInMember(org.orgId, { lane: 'onboarding', level: 'configure', role: 'admin' });
		const packet = await org.seedPacket(expired);

		expect(
			await createSupabaseOnboardingRetentionSource(admin).deleteExpiredBatch(org.orgId, 'completed', [packet], CUTOFF)
		).toBe(0);
		expect(await org.remaining([packet])).toEqual([packet]);
	});

	it('cleans up the packets older than each Organization retention period, keeps the rest, and tells its admins', async () => {
		const now = new Date();
		const monthsAgo = (months: number) => new Date(now.getTime() - months * 31 * 86_400_000);
		const day = (date: Date) => date.toISOString().slice(0, 10);
		const org = await retentionOrganization();
		const stale = await org.seedPacket({ status: 'completed', completed_at: day(monthsAgo(14)) });
		const fresh = await org.seedPacket({ status: 'completed', completed_at: day(monthsAgo(2)) });
		const staleCancelled = await org.seedPacket({ status: 'cancelled', cancelled_at: monthsAgo(14).toISOString() });
		const freshCancelled = await org.seedPacket({ status: 'cancelled', cancelled_at: monthsAgo(2).toISOString() });
		const notifyAdmins = vi.fn().mockResolvedValue(undefined);

		const result = await cleanupExpiredOnboardings(
			{ store: createSupabaseOnboardingRetentionSource(db.service), notifications: { notifyAdmins } },
			[{ id: org.orgId, retentionMonths: 12 }]
		);

		expect(result).toEqual({ deletedCount: 2, orgsAffected: 1 });
		expect((await org.remaining([stale, fresh, staleCancelled, freshCancelled])).sort()).toEqual(
			[fresh, freshCancelled].sort()
		);
		expect(notifyAdmins).toHaveBeenCalledWith(
			org.orgId,
			null,
			expect.objectContaining({ type: 'onboarding_auto_deleted' })
		);
	});
});
