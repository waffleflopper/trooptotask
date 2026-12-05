import { describe, expect, it } from 'vitest';
import type { Personnel } from './personnel.types';
import type { PersonnelExtendedInfo } from './personnelExtendedInfo.types';
import { changedDataSheetFields, dataSheetSavePayload, dataSheetValues } from './dataSheetModel';

const person: Personnel = {
	id: 'p1',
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
	maritalStatus: 'Married',
	maritalStatusDate: '2026-09-06',
	numberOfDependents: 1,
	children: [],
	civilianEducation: "Associate's, Fayetteville Tech",
	militaryEducation: ['68W AIT', 'Air Assault'],
	emergencyContactName: 'Grace Okafor',
	emergencyContactRelationship: 'Spouse',
	emergencyContactPhone: '(910) 555-0177',
	spouseName: 'Grace Okafor',
	spousePhone: '(910) 555-0177',
	vehicleMakeModel: 'Toyota Tacoma',
	vehiclePlate: 'NC PKR-4471',
	vehicleColor: 'Gray',
	personalEmail: 'daniel.okafor@example.test',
	personalPhone: '(910) 555-0148',
	addressStreet: '412 Longleaf Dr, Apt 3B',
	addressCity: 'Fayetteville',
	addressState: 'NC',
	addressZip: '28314',
	address: '412 Longleaf Dr, Apt 3B, Fayetteville, NC, 28314',
	updatedAt: '2026-09-14T15:00:00.000Z',
	updatedBy: 'SSG Alvarez'
};

describe('Data sheet changes', () => {
	it('lists nothing for an untouched draft, however the saved values were spaced', () => {
		const saved = dataSheetValues(person, info);
		const draft = { ...saved, dodId: ' 012-345 6789 ', mos: ' 68W ', militaryEducation: '68W AIT\n\n  Air Assault  ' };
		expect(changedDataSheetFields(saved, draft)).toEqual([]);
		expect(changedDataSheetFields(saved, { ...draft, dodId: '1123456789' })).toEqual(['dodId']);
	});

	it('lists each changed field once', () => {
		const saved = dataSheetValues(person, info);
		const draft = {
			...saved,
			ets: '2027-09-14',
			personalPhone: '(910) 555-0192',
			children: [{ name: 'Avery', age: '7' }]
		};
		expect(changedDataSheetFields(saved, draft)).toEqual(['ets', 'children', 'personalPhone']);
	});

	it('ignores a blank child row the user added and left empty', () => {
		const saved = dataSheetValues(person, info);
		const draft = { ...saved, children: [{ name: '', age: '' }] };
		expect(changedDataSheetFields(saved, draft)).toEqual([]);
	});

	it('compares the numbers a number input binds with the saved text', () => {
		const saved = dataSheetValues(person, { ...info, numberOfDependents: 1, children: [{ name: 'Avery', age: 7 }] });
		expect(
			changedDataSheetFields(saved, { ...saved, numberOfDependents: 1, children: [{ name: 'Avery', age: 7 }] })
		).toEqual([]);
		expect(
			changedDataSheetFields(saved, { ...saved, numberOfDependents: 2, children: [{ name: 'Avery', age: 8 }] })
		).toEqual(['numberOfDependents', 'children']);
		expect(changedDataSheetFields(saved, { ...saved, numberOfDependents: null })).toEqual(['numberOfDependents']);
	});
});

describe('Data sheet save payload', () => {
	it('sends every field, with empty Group and dates as null and counts as numbers', () => {
		const draft = {
			...dataSheetValues(person, info),
			dodId: ' 012-345 6789 ',
			groupId: '',
			ets: '',
			numberOfDependents: ' 2 ',
			children: [
				{ name: ' Avery ', age: '7' },
				{ name: 'Blake', age: '' },
				{ name: '', age: '' }
			],
			militaryEducation: ' 68W AIT \n\nAir Assault'
		};
		const payload = dataSheetSavePayload(draft);
		expect(payload.basicInfo).toEqual({
			rank: 'SGT',
			firstName: 'Daniel',
			lastName: 'Okafor',
			mos: '68W',
			clinicRole: 'Treatment NCO',
			groupId: null,
			ets: null,
			deros: null
		});
		expect(payload.extendedInfo).toMatchObject({
			dodId: '0123456789',
			numberOfDependents: 2,
			children: [
				{ name: 'Avery', age: 7 },
				{ name: 'Blake', age: null }
			],
			militaryEducation: ['68W AIT', 'Air Assault'],
			spouseName: 'Grace Okafor',
			spousePhone: '(910) 555-0177',
			vehicleColor: 'Gray'
		});
	});

	it('sends a cleared dependents count as null', () => {
		const payload = dataSheetSavePayload({ ...dataSheetValues(person, info), numberOfDependents: '' });
		expect(payload.extendedInfo.numberOfDependents).toBeNull();
	});
});
