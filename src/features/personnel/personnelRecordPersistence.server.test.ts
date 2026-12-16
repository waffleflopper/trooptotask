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
});
