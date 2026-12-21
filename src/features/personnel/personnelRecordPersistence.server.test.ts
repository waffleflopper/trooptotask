import { describe, it, expect, vi } from 'vitest';
import type { SupabaseClient } from '$lib/server/database';
import { personnelProvider } from './test-support/personnelProvider';
import { createSupabasePersonnelRecordPersistence } from './personnelRecordPersistence.server';
const SAVED = {
	id: 'person-a',
	organization_id: 'org-a',
	slug: 'smith-jamie',
	rank: 'SGT',
	last_name: 'Smith',
	first_name: 'Jamie',
	clinic_role: 'Medic',
	mos: null,
	ets: '2027-01-01',
	deros: null,
	group_id: 'alpha',
	archived_at: null
};
const INPUT = { rank: 'PFC', lastName: 'Rivera', firstName: 'Monica', clinicRole: 'Medic', slug: 'rivera-monica' };
describe('ordinary Personnel records', () => {
	it('rejects a later page failure without a partial list of reference rows', async () => {
		const ids = Array.from({ length: 1001 }, (_, i) => `row-${String(i).padStart(4, '0')}`);
		const { client, state } = personnelProvider({ personnel: ids.map((id) => ({ ...SAVED, id, slug: id })) });
		const port = createSupabasePersonnelRecordPersistence(client, 'org-a');
		state.failure = (op) =>
			op.offset === 1000 ? { code: '42501', message: 'References unavailable', status: 403 } : null;
		await expect(port.listRankReferences()).rejects.toThrow('References unavailable');
	});

	it('forwards no conflict metadata for another unique violation and never replays an uncertain committed bulk write', async () => {
		const { client, state } = personnelProvider();
		const port = createSupabasePersonnelRecordPersistence(client, 'org-a');
		state.failure = () => ({
			code: '23505',
			message: 'duplicate key value violates unique constraint "personnel_pkey"',
			details: 'Key (id)=(person-a) already exists.',
			status: 409
		});
		const refusal = await port.create(INPUT).catch((error: unknown) => error);
		expect(refusal).toEqual(new Error('duplicate key value violates unique constraint "personnel_pkey"'));
		expect(refusal).not.toHaveProperty('code');
		expect(refusal).not.toHaveProperty('details');
		state.failure = null;
		state.afterWriteFailure = true;
		await expect(port.createMany([INPUT])).rejects.toThrow('Connection lost after write');
		expect(state.rows.personnel).toHaveLength(1);
		expect(state.requests.filter((op) => op.method === 'POST')).toHaveLength(2);
	});

	describe('a list of ids longer than one database address can carry', () => {
		const people = (count: number) =>
			Array.from({ length: count }, (_, index) => ({
				...SAVED,
				id: `person-${String(index).padStart(4, '0')}`,
				slug: `person-${index}`,
				group_id: 'alpha'
			}));
		const idsIn = (url: URL) => (url.searchParams.get('id') ?? '').slice(4, -1).split(',').filter(Boolean);
		const reading = (count: number) => {
			const { client, state } = personnelProvider({ personnel: people(count) });
			return { state, port: createSupabasePersonnelRecordPersistence(client, 'org-a') };
		};
		const reads = (state: ReturnType<typeof personnelProvider>['state']) =>
			state.requests.filter((op) => op.method === 'GET');

		it('reads 250 People in groups of at most 100 ids and returns them ordered by id', async () => {
			const { state, port } = reading(250);
			const newestFirst = people(250)
				.map((person) => person.id)
				.reverse();

			const found = await port.listArchiveCandidates(newestFirst);

			expect(reads(state).map((op) => idsIn(op.url).length)).toEqual([100, 100, 50]);
			expect(found.map((person) => person.id)).toEqual(people(250).map((person) => person.id));
		});

		it('splits 101 ids in two and sends 100 as one', async () => {
			const { state, port } = reading(101);
			const ids = people(101).map((person) => person.id);

			await port.listArchiveCandidates(ids.slice(0, 100));
			await port.listArchiveCandidates(ids);

			expect(reads(state).map((op) => idsIn(op.url).length)).toEqual([100, 100, 1]);
		});

		it('asks about each distinct id once when the list repeats them', async () => {
			const { state, port } = reading(150);
			const ids = people(150).map((person) => person.id);

			const found = await port.listArchiveCandidates([...ids, ...ids, ids[0]]);

			expect(reads(state).map((op) => idsIn(op.url).length)).toEqual([100, 50]);
			expect(found).toHaveLength(150);
		});

		it('rejects the whole read, without a partial list, when a later group fails', async () => {
			const { state, port } = reading(250);
			state.failure = (op) =>
				idsIn(op.url).includes('person-0200') ? { code: '57014', message: 'Read timed out', status: 500 } : null;

			await expect(port.listArchiveCandidates(people(250).map((person) => person.id))).rejects.toThrow(
				'Read timed out'
			);
		});
	});

	describe('a bulk write', () => {
		const ids = Array.from({ length: 1000 }, (_, index) => `person-${String(index).padStart(4, '0')}`);
		const writer = (answer: { data: string[] | null; error: { code?: string; message: string } | null }) => {
			const rpc = vi.fn().mockResolvedValue(answer);
			return { rpc, port: createSupabasePersonnelRecordPersistence({ rpc } as unknown as SupabaseClient, 'org-a') };
		};

		it('moves 1000 People from several Groups in one database call, with the ids in the call and not in an address', async () => {
			const { rpc, port } = writer({ data: ids, error: null });

			const moved = await port.moveToGroup(
				ids.map((id, index) => ({ id, fromGroupId: index % 3 === 0 ? null : 'alpha', toGroupId: 'bravo' }))
			);

			expect(moved).toEqual(ids);
			expect(rpc).toHaveBeenCalledOnce();
			const [name, args] = rpc.mock.calls[0];
			expect(name).toBe('move_personnel_to_groups');
			expect(args).toMatchObject({ p_organization_id: 'org-a', p_personnel_ids: ids });
			expect(args.p_from_group_ids).toHaveLength(1000);
			expect(args.p_from_group_ids.slice(0, 2)).toEqual([null, 'alpha']);
			expect(args.p_to_group_ids).toEqual(Array(1000).fill('bravo'));
		});

		it('sets a field for 1000 People in one database call, by the column name', async () => {
			const { rpc, port } = writer({ data: ids, error: null });

			expect(await port.setEditableField([...ids, ...ids], { field: 'clinicRole', value: 'Medic' })).toEqual(ids);

			expect(rpc.mock.calls).toEqual([
				[
					'set_personnel_field',
					{ p_organization_id: 'org-a', p_personnel_ids: ids, p_field: 'clinic_role', p_value: 'Medic' }
				]
			]);
		});

		it('rejects with the database error, so no caller reports a save', async () => {
			const refused = { code: '23514', message: 'The database refused one Person' };
			await expect(
				writer({ data: null, error: refused }).port.moveToGroup([{ id: 'a', fromGroupId: null, toGroupId: 'b' }])
			).rejects.toThrow('The database refused one Person');
			await expect(
				writer({ data: null, error: refused }).port.setEditableField(['a'], { field: 'mos', value: '68W' })
			).rejects.toThrow('The database refused one Person');
		});

		it('calls nothing for an empty list', async () => {
			const { rpc, port } = writer({ data: [], error: null });

			expect(await port.moveToGroup([])).toEqual([]);
			expect(await port.setEditableField([], { field: 'mos', value: '68X' })).toEqual([]);
			expect(rpc).not.toHaveBeenCalled();
		});
	});
});
