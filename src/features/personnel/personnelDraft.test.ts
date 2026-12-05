import { describe, expect, it } from 'vitest';
import type { Group } from './contracts';
import type { Personnel } from './personnel.types';
import { personnelDraftOf, personnelPayloadOf, validatePersonnelDraft } from './personnelDraft';

const groups: Group[] = [
	{ id: 'g-1', name: '1st Platoon', sortOrder: 0, parentId: null, depth: 1 as const },
	{ id: 'g-2', name: '2nd Platoon', sortOrder: 1, parentId: null, depth: 1 as const }
];

const okafor: Personnel = {
	id: 'p-1',
	rank: 'SGT',
	lastName: 'Okafor',
	firstName: 'Daniel',
	mos: '68W',
	clinicRole: 'Treatment NCO',
	ets: '2027-03-14',
	deros: null,
	groupId: 'g-2',
	groupName: '2nd Platoon'
};

describe('validatePersonnelDraft', () => {
	const rules = { allowUnassigned: true, groups };

	it('asks for a permitted Group only for an actor with no unassigned scope', () => {
		const draft = { ...personnelDraftOf(null, 'SPC'), lastName: 'Nolan', firstName: 'Avery' };

		expect(validatePersonnelDraft(draft, { ...rules, allowUnassigned: false })).toEqual({
			groupId: 'Select a permitted Group.'
		});
		expect(validatePersonnelDraft({ ...draft, groupId: 'g-1' }, { ...rules, allowUnassigned: false })).toEqual({});
		expect(validatePersonnelDraft(draft, rules)).toEqual({});
	});
});

describe('personnelPayloadOf', () => {
	it('trims text, saves empty dates as null and names the Group', () => {
		const draft = { ...personnelDraftOf(okafor), lastName: ' Okafor ', ets: '', deros: '2027-09-01', groupId: 'g-1' };

		expect(personnelPayloadOf(draft, groups)).toEqual({
			rank: 'SGT',
			lastName: 'Okafor',
			firstName: 'Daniel',
			mos: '68W',
			clinicRole: 'Treatment NCO',
			ets: null,
			deros: '2027-09-01',
			groupId: 'g-1',
			groupName: '1st Platoon'
		});
		expect(personnelPayloadOf({ ...draft, groupId: '' }, groups)).toMatchObject({ groupId: null, groupName: '' });
	});
});
