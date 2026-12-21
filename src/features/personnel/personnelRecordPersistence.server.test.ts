import { describe, it, expect } from 'vitest';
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

		it('moves 250 People in updates of at most 100 ids and answers with everyone moved', async () => {
			const { state, port } = reading(250);

			const moved = await port.moveToGroup(
				people(250).map((person) => person.id),
				'bravo',
				{ groupId: 'alpha' }
			);

			const writes = state.requests.filter((op) => op.method === 'PATCH');
			expect(writes.map((op) => idsIn(op.url).length)).toEqual([100, 100, 50]);
			expect(moved).toHaveLength(250);
			expect(state.rows.personnel.every((row) => row.group_id === 'bravo')).toBe(true);
		});

		it('keeps the updates that saved and rejects when a later one fails, so the caller cannot report success', async () => {
			const { state, port } = reading(250);
			state.failure = (op) =>
				op.method === 'PATCH' && idsIn(op.url).includes('person-0100')
					? { code: '57014', message: 'Write timed out', status: 500 }
					: null;

			await expect(
				port.moveToGroup(
					people(250).map((person) => person.id),
					'bravo'
				)
			).rejects.toThrow('Write timed out');

			expect(state.rows.personnel.filter((row) => row.group_id === 'bravo')).toHaveLength(100);
		});

		it('repeating a move that stopped part way finishes it and answers for everyone', async () => {
			const { state, port } = reading(250);
			const ids = people(250).map((person) => person.id);
			let failing = true;
			state.failure = (op) =>
				failing && op.method === 'PATCH' && idsIn(op.url).includes('person-0200')
					? { code: '57014', message: 'Write timed out', status: 500 }
					: null;
			await expect(port.moveToGroup(ids, 'bravo')).rejects.toThrow('Write timed out');
			failing = false;

			const moved = await port.moveToGroup(ids, 'bravo');

			expect(moved).toHaveLength(250);
			expect(state.rows.personnel.every((row) => row.group_id === 'bravo')).toBe(true);
		});

		it('sets a field for 250 People in updates of at most 100 ids and reports each one updated', async () => {
			const { state, port } = reading(250);

			const updated = await port.setEditableField(
				people(250).map((person) => person.id),
				{ field: 'mos', value: '68X' }
			);

			const writes = state.requests.filter((op) => op.method === 'PATCH');
			expect(writes.map((op) => idsIn(op.url).length)).toEqual([100, 100, 50]);
			expect(updated).toHaveLength(250);
			expect(state.rows.personnel.every((row) => row.mos === '68X')).toBe(true);
		});

		it('does nothing for an empty list', async () => {
			const { state, port } = reading(1);

			expect(await port.moveToGroup([], 'bravo')).toEqual([]);
			expect(await port.setEditableField([], { field: 'mos', value: '68X' })).toEqual([]);
			expect(state.requests).toEqual([]);
		});
	});
});
