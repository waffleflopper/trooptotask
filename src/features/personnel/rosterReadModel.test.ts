import { describe, expect, it } from 'vitest';
import { createRosterReadModel } from './rosterReadModel';
import type { Personnel } from './personnel.types';

function makePerson(overrides: Partial<Personnel>): Personnel {
	return {
		id: overrides.id ?? crypto.randomUUID(),
		firstName: 'Test',
		lastName: 'Person',
		rank: 'SGT',
		mos: '11B',
		clinicRole: '',
		groupId: null,
		groupName: '',
		...overrides
	};
}

describe('createRosterReadModel', () => {
	const personnel = [
		makePerson({
			id: 'alpha-1',
			firstName: 'Alice',
			lastName: 'Smith',
			rank: 'SGT',
			mos: '11B',
			clinicRole: 'Team Leader',
			groupId: 'group-a',
			groupName: 'Alpha'
		}),
		makePerson({
			id: 'bravo-1',
			firstName: 'Bailey',
			lastName: 'Jones',
			rank: 'SSG',
			mos: '68W',
			clinicRole: 'Medic',
			groupId: 'group-b',
			groupName: 'Bravo'
		}),
		makePerson({
			id: 'unassigned-1',
			firstName: 'Casey',
			lastName: 'Adams',
			rank: 'PFC',
			mos: '25U',
			clinicRole: '',
			groupId: null,
			groupName: ''
		})
	];

	it('makes full and Scope Set views explicit', () => {
		const roster = createRosterReadModel({ personnel, groups: [], pinnedGroupIds: [], fallbackGroupName: 'Test Unit' });

		expect(roster.full().personnel.map((person) => person.id)).toEqual(['alpha-1', 'bravo-1', 'unassigned-1']);
		expect(roster.scoped({ kind: 'groups', groupIds: ['group-b'] }).personnel.map((person) => person.id)).toEqual([
			'bravo-1'
		]);
		expect(roster.scoped({ kind: 'organization' }).personnel.map((person) => person.id)).toEqual([
			'alpha-1',
			'bravo-1',
			'unassigned-1'
		]);
	});

	it('keeps ungrouped Personnel Records out of whole-Group Scope Sets', () => {
		const roster = createRosterReadModel({ personnel, groups: [], pinnedGroupIds: [], fallbackGroupName: 'Test Unit' });

		expect(
			roster.scoped({ kind: 'groups', groupIds: ['group-a', 'group-b'] }).personnel.map((person) => person.id)
		).toEqual(['alpha-1', 'bravo-1']);
	});

	it('keeps archived and unassigned records outside active Group-scoped views', () => {
		const roster = createRosterReadModel({
			personnel: [
				...personnel,
				makePerson({
					id: 'archived-alpha',
					lastName: 'Zulu',
					groupId: 'group-a',
					groupName: 'Alpha',
					archivedAt: '2026-01-01'
				}),
				makePerson({ id: 'archived-unassigned', archivedAt: '2026-01-01' })
			],
			groups: [],
			pinnedGroupIds: []
		});

		expect(
			roster.scoped({ kind: 'groups', groupIds: ['group-a'] }, { status: 'active' }).personnel.map((p) => p.id)
		).toEqual(['alpha-1']);
		expect(
			roster.scoped({ kind: 'groups', groupIds: ['group-a'] }, { status: 'archived' }).personnel.map((p) => p.id)
		).toEqual(['archived-alpha']);
		expect(
			roster.scoped({ kind: 'groups', groupIds: ['group-a'] }, { status: 'all' }).personnel.map((p) => p.id)
		).toEqual(['alpha-1', 'archived-alpha']);
	});
});
