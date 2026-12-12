import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { disposableSupabase, must, type DisposableSupabase } from '$lib/access/test-support/disposableSupabase.server';
import { createInMemoryDataStore } from './inMemoryRows';

let db: DisposableSupabase;

beforeAll(() => {
	db = disposableSupabase();
});

// The row store sorts the way these queries do. A test that reads rows in order relies on this agreement.
const lastNames = ['Zimmer', 'abbott', 'Adams', 'de la Cruz', 'Delgado', "O'Neil", 'Oneal'];
const retirements = ['2027-03-01', null, '2026-01-15', null, '2028-06-30', '2026-01-15', null];

describe('Ordering rows in Postgres, as the row store orders them', () => {
	async function seed() {
		const orgId = await db.createOrganization();
		const rows = lastNames.map((last_name, index) => ({
			last_name,
			deros: retirements[index],
			first_name: 'Jamie',
			rank: 'SGT',
			slug: `contract-${randomUUID()}`
		}));
		await must(db.service.from('personnel').insert(rows.map((row) => ({ ...row, organization_id: orgId }))));
		const store = createInMemoryDataStore();
		store.seed(
			'personnel',
			rows.map((row) => ({ ...row, organization_id: orgId }))
		);
		return { orgId, store };
	}

	it.each([true, false])(
		'sorts text by collation and puts NULL above every value (ascending: %s)',
		async (ascending) => {
			const { orgId, store } = await seed();
			const orderBy = [
				{ column: 'deros', ascending },
				{ column: 'last_name', ascending: true }
			];

			const stored = await must(
				db.service
					.from('personnel')
					.select('last_name')
					.eq('organization_id', orgId)
					.order('deros', { ascending })
					.order('last_name', { ascending: true })
			);
			const fixture = await store.findMany<{ last_name: string }>('personnel', orgId, undefined, { orderBy });

			expect(fixture.map((row) => row.last_name)).toEqual(stored.map((row) => row.last_name));
		}
	);

	it('sorts NULL last when ascending and first when descending, and names by collation, not character code', async () => {
		const { orgId } = await seed();

		const ascending = await must(
			db.service.from('personnel').select('deros').eq('organization_id', orgId).order('deros', { ascending: true })
		);
		const descending = await must(
			db.service.from('personnel').select('deros').eq('organization_id', orgId).order('deros', { ascending: false })
		);
		const names = await must(
			db.service.from('personnel').select('last_name').eq('organization_id', orgId).order('last_name')
		);

		expect(ascending.map((row) => row.deros)).toEqual([
			'2026-01-15',
			'2026-01-15',
			'2027-03-01',
			'2028-06-30',
			null,
			null,
			null
		]);
		expect(descending.map((row) => row.deros)).toEqual([
			null,
			null,
			null,
			'2028-06-30',
			'2027-03-01',
			'2026-01-15',
			'2026-01-15'
		]);
		expect(names.map((row) => row.last_name)).toEqual([
			'abbott',
			'Adams',
			'de la Cruz',
			'Delgado',
			"O'Neil",
			'Oneal',
			'Zimmer'
		]);
	});
});
