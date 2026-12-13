import { beforeAll, describe, expect, it } from 'vitest';
import { groupCoverageForTest } from '$lib/access/test-support/groupCoverage';
import { disposableSupabase, must, type DisposableSupabase } from '$lib/access/test-support/disposableSupabase.server';
import { createSupabaseSignInRosterPersistence } from './rosterPersistence.server';

let db: DisposableSupabase;

beforeAll(() => {
	db = disposableSupabase();
});

const noFilter = { title: '', createdFrom: null, createdBefore: null, limit: 50, offset: 0 };

async function rosterOrganization() {
	const orgId = await db.createOrganization();
	const viewer = await db.signInMember(orgId, { lane: 'training', level: 'view' });
	const userId = (await viewer.auth.getUser()).data.user!.id;

	async function seed(rows: Array<{ title: string; created_at: string; signed_file_path?: string | null }>) {
		await must(
			db.service.from('sign_in_rosters').insert(
				rows.map((row) => ({
					...row,
					organization_id: orgId,
					created_by: userId,
					personnel_snapshot: [],
					scope_group_ids: []
				}))
			)
		);
	}

	return {
		seed,
		roster: createSupabaseSignInRosterPersistence(viewer, { orgId, scopeSet: { kind: 'organization' } }),
		emptyScopeRoster: createSupabaseSignInRosterPersistence(viewer, {
			orgId,
			scopeSet: groupCoverageForTest({ kind: 'groups', groupIds: [] })
		})
	};
}

const titles = async (list: ReturnType<typeof createSupabaseSignInRosterPersistence>['list'], title: string) =>
	(await list({ ...noFilter, title })).data.map((row) => row.title);

describe('Sign-in roster list in Postgres', () => {
	it('lists the newest rosters first, counts them all and the unsigned ones, and pages by offset', async () => {
		const org = await rosterOrganization();
		await org.seed([
			{ title: 'Old', created_at: '2026-01-01T00:00:00Z', signed_file_path: 'scan.pdf' },
			{ title: 'New', created_at: '2026-03-01T00:00:00Z' },
			{ title: 'Middle', created_at: '2026-02-01T00:00:00Z' }
		]);

		const all = await org.roster.list(noFilter);
		expect(all.data.map((row) => row.title)).toEqual(['New', 'Middle', 'Old']);
		expect([all.count, all.unsigned]).toEqual([3, 2]);
		const page = await org.roster.list({ ...noFilter, limit: 1, offset: 1 });
		expect(page.data.map((row) => row.title)).toEqual(['Middle']);
		expect([page.count, page.unsigned]).toEqual([3, 2]);
	});

	it('keeps rosters created from the first instant up to, not including, the second', async () => {
		const org = await rosterOrganization();
		await org.seed([
			{ title: 'Before', created_at: '2026-01-31T23:59:59Z' },
			{ title: 'From', created_at: '2026-02-01T00:00:00Z' },
			{ title: 'Inside', created_at: '2026-02-15T00:00:00Z' },
			{ title: 'Until', created_at: '2026-03-01T00:00:00Z' }
		]);

		const found = await org.roster.list({
			...noFilter,
			createdFrom: '2026-02-01T00:00:00Z',
			createdBefore: '2026-03-01T00:00:00Z'
		});
		expect(found.data.map((row) => row.title)).toEqual(['Inside', 'From']);
		expect(found.count).toBe(2);
	});

	it('matches a title part in any case, takes . and [ literally, and lets % and _ stand for any text', async () => {
		const org = await rosterOrganization();
		await org.seed(
			[
				'Weekly Sign-In',
				'v1.2 roster',
				'v1x2 roster',
				'Range [A]',
				'Range A',
				'100% ready',
				'100 ready',
				'a_c',
				'abc'
			].map((title, index) => ({ title, created_at: `2026-01-0${index + 1}T00:00:00Z` }))
		);

		expect(await titles(org.roster.list, 'weekly sign')).toEqual(['Weekly Sign-In']);
		expect(await titles(org.roster.list, 'V1.2')).toEqual(['v1.2 roster']);
		expect(await titles(org.roster.list, '[a]')).toEqual(['Range [A]']);
		// Postgres reads the user's % and _ as wildcards; the adapter does not escape them.
		expect(await titles(org.roster.list, '100%')).toEqual(['100 ready', '100% ready']);
		expect(await titles(org.roster.list, 'a_c')).toEqual(['abc', 'a_c']);
	});

	it('lists nothing for a member whose Group scope is empty', async () => {
		const org = await rosterOrganization();
		await org.seed([{ title: 'Roster', created_at: '2026-01-01T00:00:00Z' }]);

		expect(await org.emptyScopeRoster.list(noFilter)).toEqual({ data: [], count: 0, unsigned: 0 });
	});
});
