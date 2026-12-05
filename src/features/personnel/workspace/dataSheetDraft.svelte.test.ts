import { describe, expect, it, vi } from 'vitest';
import type { Personnel } from '../personnel.types';
import type { PersonnelExtendedInfo } from '../personnelExtendedInfo.types';
import { DataSheetDraft } from './dataSheetDraft.svelte';

const person: Personnel = {
	id: 'p1',
	slug: 'okafor-daniel',
	rank: 'SGT',
	firstName: 'Daniel',
	lastName: 'Okafor',
	mos: '68W',
	clinicRole: 'Treatment NCO',
	groupId: 'g1',
	groupName: '2nd Platoon',
	ets: '2027-03-14',
	deros: null
};

const info: PersonnelExtendedInfo = {
	dodId: '0123456789',
	bloodType: 'O+',
	basd: '2020-06-02',
	dateOfRank: '2024-02-01',
	maritalStatus: 'Single',
	maritalStatusDate: '',
	numberOfDependents: 0,
	children: [],
	civilianEducation: '',
	militaryEducation: [],
	emergencyContactName: '',
	emergencyContactRelationship: '',
	emergencyContactPhone: '',
	spouseName: '',
	spousePhone: '',
	vehicleMakeModel: '',
	vehiclePlate: '',
	vehicleColor: '',
	personalEmail: '',
	personalPhone: '',
	addressStreet: '',
	addressCity: '',
	addressState: '',
	addressZip: '',
	address: '',
	updatedAt: null,
	updatedBy: null
};

function draftWith(response: Response) {
	const fetchMock = vi.fn().mockResolvedValue(response);
	const draft = new DataSheetDraft({ orgId: 'org-1', person, info }, { fetch: fetchMock as typeof fetch });
	return { draft, fetchMock };
}

describe('DataSheetDraft', () => {
	it('saves both halves in one request and resets its baseline to the saved record', async () => {
		const saved = { ...person, mos: '68X' };
		const { draft, fetchMock } = draftWith(
			Response.json({ saved: true, person: saved, extendedInfo: { ...info, personalPhone: '(910) 555-0148' } })
		);
		draft.values.mos = '68X';
		draft.values.personalPhone = '(910) 555-0148';

		const result = await draft.save();

		expect(result?.person.mos).toBe('68X');
		expect(fetchMock).toHaveBeenCalledTimes(1);
		const [url, init] = fetchMock.mock.calls[0];
		expect(url).toBe('/org/org-1/api/personnel/p1/data-sheet');
		expect(init.method).toBe('PUT');
		expect(JSON.parse(init.body)).toMatchObject({
			basicInfo: { mos: '68X', lastName: 'Okafor' },
			extendedInfo: { personalPhone: '(910) 555-0148', bloodType: 'O+' }
		});
		expect(draft.changeCount).toBe(0);
	});
});
