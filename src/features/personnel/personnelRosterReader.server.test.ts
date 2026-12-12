import { describe, it, expect } from 'vitest';
import { personnelProvider } from './test-support/personnelProvider';
import { createSupabasePersonnelRosterReader } from './personnelRosterReader.server';
const SAVED = {
	organization_id: 'org-a',
	slug: 'smith-jamie',
	rank: 'SGT',
	last_name: 'Smith',
	first_name: 'Jamie',
	clinic_role: 'Medic',
	mos: null,
	ets: null,
	deros: null,
	group_id: 'alpha',
	archived_at: null
};
describe('ordinary Personnel roster persistence', () => {
	it('rejects a later page failure without publishing a partial roster', async () => {
		const { client, state } = personnelProvider({
			personnel: Array.from({ length: 1001 }, (_, i) => ({ ...SAVED, id: `p-${i}` }))
		});
		state.failure = (op) => (op.offset === 1000 ? { code: '42501', message: 'Roster unavailable', status: 403 } : null);
		await expect(createSupabasePersonnelRosterReader(client, 'org-a').list()).rejects.toThrow('Roster unavailable');
	});
});
