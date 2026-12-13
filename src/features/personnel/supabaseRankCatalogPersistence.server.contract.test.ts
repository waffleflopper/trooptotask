import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { disposableSupabase, must, type DisposableSupabase } from '$lib/access/test-support/disposableSupabase.server';
import type { RankCatalogSave } from './rankCatalogPersistence';
import { createSupabaseRankCatalogPersistence } from './supabaseRankCatalogPersistence.server';

let db: DisposableSupabase;

beforeAll(() => {
	db = disposableSupabase();
});

const entry = (code: string, row: Partial<RankCatalogSave> = {}): RankCatalogSave => ({
	code,
	label: `Label ${code}`,
	service: 'army',
	category: 'enlisted',
	pay_grade: 'E-5',
	state: 'active',
	source: 'custom',
	sort_order: 5,
	...row
});

async function catalogOrganization() {
	const orgId = await db.createOrganization();
	const admin = await db.signInMember(orgId, { lane: 'personnel', level: 'configure', role: 'admin' });
	const viewer = await db.signInMember(orgId, { lane: 'personnel', level: 'view' });
	return {
		orgId,
		catalog: createSupabaseRankCatalogPersistence(admin, orgId),
		viewerCatalog: createSupabaseRankCatalogPersistence(viewer, orgId),
		async stored(code: string) {
			return must(
				db.service.from('organization_rank_catalog').select('*').eq('organization_id', orgId).eq('code', code).single()
			);
		}
	};
}

describe('Rank catalog in Postgres', () => {
	it('saves a new code and updates an existing one in place, keeping its id', async () => {
		const org = await catalogOrganization();
		const code = `C-${randomUUID()}`;

		const [created] = await org.catalog.saveEntries([entry(code)]);
		const [updated] = await org.catalog.saveEntries([
			entry(code, { label: 'Renamed', sort_order: 9, state: 'retired' })
		]);

		expect(updated).toMatchObject({ id: created.id, code, label: 'Renamed', sort_order: 9, state: 'retired' });
		expect(await org.catalog.listEntries()).toEqual([updated]);
		expect(await org.catalog.findEntryByCode(code)).toEqual(updated);
		expect(await org.catalog.findEntryByCode('missing')).toBeNull();
	});

	it('lets two Organizations hold one code each, and saves nothing for a viewer', async () => {
		const org = await catalogOrganization();
		const other = await catalogOrganization();
		const code = `C-${randomUUID()}`;

		await org.catalog.saveEntries([entry(code, { label: 'Mine' })]);
		await other.catalog.saveEntries([entry(code, { label: 'Theirs' })]);
		await expect(org.viewerCatalog.saveEntries([entry(`V-${randomUUID()}`)])).rejects.toThrow('row-level security');

		expect((await org.stored(code)).label).toBe('Mine');
		expect((await other.stored(code)).label).toBe('Theirs');
		expect(await org.catalog.listEntries()).toHaveLength(1);
	});

	it('changes the state of only the codes that are not in it, and patches one entry by id', async () => {
		const org = await catalogOrganization();
		const [first, second] = await org.catalog.saveEntries([entry(`A-${randomUUID()}`), entry(`B-${randomUUID()}`)]);
		await org.catalog.setStatesByCodes([second.code], 'retired');

		const changed = await org.catalog.setStatesByCodes([first.code, second.code, 'missing'], 'retired');
		expect(changed.map((row) => row.code)).toEqual([first.code]);
		expect(await org.catalog.setStatesByCodes([], 'active')).toEqual([]);

		const patched = await org.catalog.patchEntryById(first.id, {
			...entry(first.code),
			label: 'Patched',
			state: undefined
		});
		expect(patched).toMatchObject({ id: first.id, label: 'Patched', state: 'retired' });
	});
});
