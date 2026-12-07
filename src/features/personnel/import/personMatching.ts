import { personFullName } from '$lib/domain/personName';
import type { ImportReference, ReferenceOption } from '$lib/components/patterns/import-flow';
import type { Group } from '../group.types';
import { groupExportPath } from '../groupPath';
import { buildGroupTree } from '../groupTree';
import type { Personnel } from '../personnel.types';
import type { PersonnelDodId } from '../personnelSheetPersistence';
import { normalizeDodId } from '../dodId';
import type { PersonNameColumns } from './personnelImportColumns';

const GROUP_WORDS: Readonly<Record<string, string>> = {
	plt: 'platoon',
	pltn: 'platoon',
	sqd: 'squad',
	sec: 'section',
	sect: 'section',
	co: 'company',
	tm: 'team',
	hq: 'headquarters',
	hqs: 'headquarters',
	det: 'detachment'
};

export function normalizeName(value: string): string {
	return value
		.normalize('NFKD')
		.replace(/[̀-ͯ]/g, '')
		.toLowerCase()
		.replace(/[.']/g, '')
		.replace(/[-\s]+/g, ' ')
		.trim();
}

export function personNameKey(lastName: string, firstName: string): string {
	return JSON.stringify([normalizeName(lastName), normalizeName(firstName).replace(/ [a-z]$/, '')]);
}

export function compactRank(value: string): string {
	return value.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function groupWords(value: string): string {
	return normalizeName(value)
		.split(' ')
		.map((word) => GROUP_WORDS[word] ?? word)
		.join(' ');
}

/** The Group column an export writes for each person: the full path, or the saved name for a Group outside `groups`. */
export function personGroupPaths(groups: readonly Group[]): (person: Personnel) => string {
	const tree = buildGroupTree(groups);
	const paths = new Map<string, string>();
	return (person) => {
		const id = person.groupId;
		if (!id || !tree.node(id)) return person.groupName;
		let path = paths.get(id);
		if (path === undefined) {
			path = groupExportPath(tree, id);
			paths.set(id, path);
		}
		return path;
	};
}

/**
 * The people a Group cell points at. The exported path matches exactly first, because Group names are unique
 * per parent case-sensitively. A path typed loosely comes next, then a bare Group name.
 */
export function peopleInGroup(
	people: readonly Personnel[],
	cell: string,
	pathOf: (person: Personnel) => string
): readonly Personnel[] {
	const wanted = groupWords(cell);
	const tiers: ((person: Personnel) => boolean)[] = [
		(person) => pathOf(person) === cell,
		(person) => groupWords(pathOf(person)) === wanted,
		(person) => groupWords(person.groupName) === wanted
	];
	for (const tier of tiers) {
		const kept = people.filter(tier);
		if (kept.length) return kept;
	}
	return [];
}

interface PersonLookup {
	name: string;
	group: string;
	rank: string;
	dodId: string;
}

/** The key is JSON, so no name, Group or rank can run into another part of it. */
export function personLookup(fields: Partial<Record<string, string>>): { key: string; display: string } | null {
	const lastName = fields.lastName?.trim();
	const firstName = fields.firstName?.trim();
	if (!lastName || !firstName) return null;
	const lookup: PersonLookup = {
		name: personNameKey(lastName, firstName),
		group: (fields.groupName ?? '').trim().replace(/\s+/g, ' '),
		rank: compactRank(fields.rank ?? ''),
		dodId: normalizeDodId(fields.dodId ?? '')
	};
	return { key: JSON.stringify(lookup), display: `${lastName}, ${firstName}` };
}

export function parsePersonLookup(key: string): PersonLookup {
	return JSON.parse(key) as PersonLookup;
}

export function personOption(person: Personnel): ReferenceOption<Personnel> {
	return {
		id: person.id,
		label: personFullName(person).trim(),
		hint: person.groupName || 'No group',
		value: person
	};
}

export function indexByName(roster: readonly Personnel[]): ReadonlyMap<string, readonly Personnel[]> {
	const byName = new Map<string, Personnel[]>();
	for (const person of roster) {
		const key = personNameKey(person.lastName, person.firstName);
		const people = byName.get(key);
		if (people) people.push(person);
		else byName.set(key, [person]);
	}
	return byName;
}

function narrowed(people: readonly Personnel[], kept: readonly Personnel[]): readonly Personnel[] {
	return kept.length ? kept : people;
}

function indexDodIdHolders(people: ReadonlyMap<string, Personnel>, dodIds: readonly PersonnelDodId[]) {
	const byDodId = new Map<string, Personnel | null>();
	for (const { personnelId, dodId } of dodIds) {
		const person = people.get(personnelId);
		if (person) byDodId.set(dodId, byDodId.has(dodId) ? null : person);
	}
	return byDodId;
}

export function indexByDodId(roster: readonly Personnel[], dodIds: readonly PersonnelDodId[]) {
	return indexDodIdHolders(new Map(roster.filter((person) => !person.archivedAt).map((p) => [p.id, p])), dodIds);
}

export function indexArchivedByDodId(archived: readonly Personnel[], dodIds: readonly PersonnelDodId[]) {
	return indexDodIdHolders(new Map(archived.map((person) => [person.id, person])), dodIds);
}

export function rosterPersonReference<C extends PersonNameColumns>(
	roster: readonly Personnel[],
	dodIds: readonly PersonnelDodId[] = [],
	groups: readonly Group[] = []
): ImportReference<C, Personnel> & { required: true; whenMissing: 'ask' } {
	const byName = indexByName(roster);
	const byDodId = indexByDodId(roster, dodIds);
	const groupPath = personGroupPaths(groups);
	return {
		label: 'person',
		reads: ['lastName', 'firstName'],
		required: true,
		whenMissing: 'ask',
		options: roster.map(personOption),
		key: (raw) => personLookup(raw),
		find(key) {
			const { name, group, rank, dodId } = parsePersonLookup(key);
			const byId = dodId ? byDodId.get(dodId) : null;
			if (byId) return { kind: 'one', option: personOption(byId) };
			let people = byName.get(name) ?? [];
			if (people.length === 0) return { kind: 'none' };
			if (group) people = narrowed(people, peopleInGroup(people, group, groupPath));
			if (rank)
				people = narrowed(
					people,
					people.filter((person) => compactRank(person.rank) === rank)
				);
			return people.length === 1
				? { kind: 'one', option: personOption(people[0]) }
				: { kind: 'many', candidates: people.map(personOption) };
		}
	};
}
