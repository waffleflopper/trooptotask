import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import type { Group } from '$features/personnel/group.types';
import { groupExportPath, resolveGroupPath } from '$features/personnel/groupPath';
import { canMoveUnder } from '$features/personnel/groupStructure';
import { buildGroupTree, groupRows } from '$features/personnel/groupTree';
import { lastFirstSplitter } from '$features/personnel/import/personnelImportColumns';
import { personNameKey, rosterPersonReference } from '$features/personnel/import/personMatching';
import { groupReference, personMatchReference } from '$features/personnel/import/personnelReferences';
import type { Personnel } from '$features/personnel/personnel.types';
import { BUILT_IN_RANK_CATALOG } from '$features/personnel/rankCatalog';
import { nestRosterBands } from '$features/personnel/rosterBands';
import { rosterExportRows } from '$features/personnel/rosterExport';
import { createRosterReadModel, type RosterStatus } from '$features/personnel/rosterReadModel';
import { personFullName } from '$lib/domain/personName';

vi.mock('$app/navigation', () => ({ invalidate: vi.fn(async () => {}) }));

const GROUP_NAMES = ['HQ', 'hq', 'Ops', 'S1|S4', '1st Platoon', '1st Squad', 'Alpha Team'];
const LAST_NAMES = ['Garcia', 'García', 'garcia', 'Ab Rahman', 'Van Der Berg', "O'Brien", 'Li'];
const FIRST_NAMES = ['Luis', 'Ann', 'Mary', 'Jo Ann'];
const CODES = BUILT_IN_RANK_CATALOG.map((entry) => entry.code);

// A Group catalog the database can hold: sibling names unique (groups_sibling_name_key), depth 1-3 (groups_path_shape),
// no cycles (set_group_path), no " / " in a name.
function forestOf(names: readonly string[]) {
	return fc
		.array(fc.record({ name: fc.constantFrom(...names), parent: fc.nat(), root: fc.boolean(), sortOrder: fc.nat(3) }), {
			maxLength: 12
		})
		.map((specs) => {
			const groups: Group[] = [];
			for (const [index, spec] of specs.entries()) {
				const open = groups.filter((group) => group.depth < 3);
				const parent = spec.root || open.length === 0 ? null : open[spec.parent % open.length];
				const parentId = parent?.id ?? null;
				if (groups.some((group) => group.parentId === parentId && group.name === spec.name)) continue;
				const depth = ((parent?.depth ?? 0) + 1) as Group['depth'];
				groups.push({ id: `g${index}`, name: spec.name, sortOrder: spec.sortOrder, parentId, depth });
			}
			return groups;
		});
}

function personIn(groups: readonly Group[], index: number, spec: PersonSpec): Personnel {
	const group = spec.group === null || groups.length === 0 ? undefined : groups[spec.group % groups.length];
	const groupId = spec.ghost ? 'deleted-group' : (group?.id ?? null);
	return {
		id: `p${index}`,
		rank: spec.rank,
		lastName: spec.lastName,
		firstName: spec.firstName,
		mos: '68W',
		clinicRole: '',
		groupId,
		groupName: group && !spec.ghost ? group.name : '',
		archivedAt: spec.archived ? '2026-01-01T00:00:00Z' : null
	};
}

type PersonSpec = {
	group: number | null;
	ghost: boolean;
	rank: string;
	lastName: string;
	firstName: string;
	archived: boolean;
};
const personSpec: fc.Arbitrary<PersonSpec> = fc.record({
	group: fc.option(fc.nat(), { nil: null }),
	ghost: fc.constant(false),
	rank: fc.constantFrom('SGT', 'PV1', 'CPT', 'PO1'),
	lastName: fc.constantFrom(...LAST_NAMES),
	firstName: fc.constantFrom(...FIRST_NAMES),
	archived: fc.boolean()
});
const rosterOf = (spec: fc.Arbitrary<PersonSpec>) =>
	fc
		.tuple(forestOf(GROUP_NAMES), fc.array(spec, { maxLength: 15 }))
		.map(([groups, specs]) => ({ groups, people: specs.map((s, index) => personIn(groups, index, s)) }));
const withGhosts = personSpec.chain((spec) => fc.boolean().map((ghost) => ({ ...spec, ghost })));

function exportedImportRow(person: Personnel, groups: readonly Group[]) {
	const [row] = rosterExportRows([person], () => ({ kind: 'pending' }), [], groups);
	return {
		rank: String(row.rank),
		lastName: String(row.lastName),
		firstName: String(row.firstName),
		groupName: String(row.group)
	};
}

function countBy<T>(lists: readonly (readonly T[])[]): Map<T, number> {
	const counts = new Map<T, number>();
	for (const item of lists.flat()) counts.set(item, (counts.get(item) ?? 0) + 1);
	return counts;
}

describe('personnel roster invariants', () => {
	describe('group membership (groupTree.ts, rosterBands.ts)', () => {
		it('nested and flat bands hold each person in a known group exactly once, and group rows partition everyone', () => {
			fc.assert(
				fc.property(rosterOf(withGhosts), ({ groups, people }) => {
					const tree = buildGroupTree(groups);
					const known = people.filter((person) => tree.node(person.groupId ?? ''));
					for (const nested of [true, false]) {
						const bands = tree.bands(people, (person) => person.groupId, { nested });
						const hqs: Personnel[][] = [];
						const visit = (band: (typeof bands)[number]): void => {
							hqs.push([...band.hq]);
							band.children.forEach(visit);
						};
						bands.forEach(visit);
						const counts = countBy(hqs);
						for (const person of people) expect(counts.get(person) ?? 0).toBe(known.includes(person) ? 1 : 0);
						expect(bands.reduce((sum, band) => sum + band.count, 0)).toBe(known.length);
					}
					for (const showSubGroups of [true, false]) {
						const tops = groupRows(tree, people, (person) => person.groupId, showSubGroups).map((set) => set.top.items);
						const counts = countBy(tops);
						for (const person of people) expect(counts.get(person)).toBe(1);
					}
				})
			);
		});

		it('nestRosterBands lists each roster person in exactly one band', () => {
			fc.assert(
				fc.property(rosterOf(withGhosts), fc.boolean(), ({ groups, people }, nested) => {
					const tree = buildGroupTree(groups);
					const sections = createRosterReadModel({ personnel: people, groups, pinnedGroupIds: [] }).full()
						.personnelByGroup;
					const counts = countBy(nestRosterBands(tree, sections, nested).map((band) => band.personnel));
					for (const person of people) expect(counts.get(person)).toBe(1);
				})
			);
		});

		it('canMoveUnder allows exactly the moves that keep the catalog acyclic and at most three levels deep', () => {
			fc.assert(
				fc.property(forestOf(GROUP_NAMES), fc.nat(), fc.option(fc.nat(), { nil: null }), (groups, pick, parentPick) => {
					if (groups.length === 0) return;
					const group = groups[pick % groups.length];
					const parentId = parentPick === null ? null : groups[parentPick % groups.length].id;
					const moved = groups.map((g) => (g.id === group.id ? { ...g, parentId } : g));
					const after = buildGroupTree(moved);
					const acyclic = after.ordered.length === moved.length;
					const shallow = after.ordered.every((node) => node.level < 3);
					const valid = group.parentId !== parentId && acyclic && shallow;
					expect(canMoveUnder(buildGroupTree(groups), group.id, parentId)).toBe(valid);
				})
			);
		});
	});

	describe('roster views (rosterReadModel.ts)', () => {
		it('a view only holds input people of its status and scope, once each, in their own band, and search narrows it', () => {
			fc.assert(
				fc.property(
					rosterOf(withGhosts),
					fc.constantFrom<RosterStatus>('active', 'archived', 'all'),
					fc.constantFrom('', 'garcia', 'sgt', 'hq', 'ann 68w'),
					fc.nat(),
					fc.boolean(),
					({ groups, people }, status, search, scopePick, scoped) => {
						const model = createRosterReadModel({ personnel: people, groups, pinnedGroupIds: [] });
						const scopeIds = groups.filter((_, index) => (index + scopePick) % 2 === 0).map((group) => group.id);
						const pick = (options: object) =>
							scoped ? model.scoped({ kind: 'groups', groupIds: scopeIds }, options) : model.full(options);
						const view = pick({ status, search });
						const unsearched = pick({ status });
						expect(new Set(view.personnel).size).toBe(view.personnel.length);
						for (const person of view.personnel) {
							expect(people).toContain(person);
							expect(unsearched.personnel).toContain(person);
							if (status === 'active') expect(person.archivedAt).toBeFalsy();
							if (status === 'archived') expect(person.archivedAt).toBeTruthy();
							if (scoped) expect(scopeIds).toContain(person.groupId);
						}
						for (const band of view.personnelByGroup) {
							for (const person of band.personnel) expect(person.groupId).toBe(band.groupId);
						}
						if (!search) expect(view.personnel.length).toBe(unsearched.personnel.length);
					}
				)
			);
		});
	});

	describe('export and import round trips (groupPath.ts, personnelReferences.ts, personnelImportColumns.ts)', () => {
		it('when group names are unique ignoring case, every exported group path resolves back to its own group', () => {
			const distinct = ['HQ', 'Ops', 'S1|S4', '1st Platoon', '1st Squad', 'Alpha Team'];
			fc.assert(
				fc.property(forestOf(distinct), (groups) => {
					const unique = new Set(groups.map((group) => group.name.toLowerCase())).size === groups.length;
					if (!unique) return;
					const tree = buildGroupTree(groups);
					const reference = groupReference(groups, { canCreate: false, allowUnassigned: true });
					for (const group of groups) {
						const path = groupExportPath(tree, group.id);
						expect(resolveGroupPath(tree, path)).toEqual({ kind: 'found', id: group.id });
						const key = reference.key({ groupName: path })!.key;
						expect(reference.find(key)).toMatchObject({ kind: 'one', option: { id: group.id } });
					}
				})
			);
		});

		it('an exported active person whose name is unique on the roster re-imports as that active person, never as an archived one', () => {
			fc.assert(
				fc.property(rosterOf(personSpec), ({ groups, people }) => {
					const active = people.filter((person) => !person.archivedAt);
					const archived = people.filter((person) => person.archivedAt);
					const reference = personMatchReference(active, [], archived);
					const nameKey = (p: Personnel) => personNameKey(p.lastName, p.firstName);
					for (const person of active) {
						const row = exportedImportRow(person, groups);
						const sameName = active.filter((other) => nameKey(other) === nameKey(person));
						if (sameName.length !== 1 || row.groupName.includes('|')) continue;
						const key = reference.key(row)!.key;
						expect(reference.find(key)).toMatchObject({
							kind: 'one',
							option: { value: { kind: 'person', person, archived: false, by: 'name' } }
						});
					}
				})
			);
		});

		it('a "Rank Last, First" name splits back into its rank and names, and join writes the same text as personFullName', () => {
			const splitter = lastFirstSplitter(BUILT_IN_RANK_CATALOG);
			fc.assert(
				fc.property(fc.constantFrom(...LAST_NAMES), fc.constantFrom(...FIRST_NAMES), (lastName, firstName) => {
					for (const rank of CODES) {
						const text = splitter.join!({ rank, lastName, firstName });
						expect(text).toBe(personFullName({ rank, lastName, firstName }));
						expect(splitter.split(text)).toEqual({ rank, lastName, firstName });
					}
				})
			);
		});
	});

	describe('counterexamples', () => {
		const group = (id: string, name: string, parentId: string | null = null, depth: Group['depth'] = 1): Group => ({
			id,
			name,
			sortOrder: 0,
			parentId,
			depth
		});
		const person = (id: string, home: Group): Personnel => ({
			id,
			rank: 'SGT',
			lastName: 'Garcia',
			firstName: 'Luis',
			mos: '68W',
			clinicRole: '',
			groupId: home.id,
			groupName: home.name,
			archivedAt: null
		});

		it('a top-level group exports as "HQ" but re-imports as ambiguous when a sub-group is also named HQ', () => {
			const groups = [group('hq', 'HQ'), group('co', 'A Company'), group('co-hq', 'HQ', 'co', 2)];
			const tree = buildGroupTree(groups);
			expect(groupExportPath(tree, 'hq')).toBe('HQ');
			expect(resolveGroupPath(tree, 'HQ')).toEqual({ kind: 'ambiguous', ids: ['co-hq', 'hq'] });
			const reference = groupReference(groups, { canCreate: false, allowUnassigned: true });
			expect(reference.find(reference.key({ groupName: 'HQ' })!.key).kind).toBe('many');
		});

		it('sibling groups "HQ" and "hq" are distinct in the database but both export paths re-import as ambiguous', () => {
			const groups = [group('a', 'HQ'), group('b', 'hq')];
			const tree = buildGroupTree(groups);
			expect(groupExportPath(tree, 'a')).not.toBe(groupExportPath(tree, 'b'));
			expect(resolveGroupPath(tree, groupExportPath(tree, 'a'))).toEqual({ kind: 'ambiguous', ids: ['b', 'a'] });
		});

		it('two people with one name in different sub-groups stay ambiguous on re-import, though the Group column tells them apart', () => {
			const platoon = group('plt', '1st Platoon');
			const squads = [group('sq1', '1st Squad', 'plt', 2), group('sq2', '2nd Squad', 'plt', 2)];
			const groups = [platoon, ...squads];
			const people = [person('p1', squads[0]), person('p2', squads[1])];
			const reference = personMatchReference(people);
			const row = exportedImportRow(people[0], groups);
			expect(row.groupName).toBe('1st Platoon / 1st Squad');
			expect(reference.find(reference.key(row)!.key).kind).toBe('many');

			const roots = [group('r1', 'Ops'), group('r2', 'HQ')];
			const rootPeople = [person('p1', roots[0]), person('p2', roots[1])];
			const rootReference = personMatchReference(rootPeople);
			expect(rootReference.find(rootReference.key(exportedImportRow(rootPeople[0], roots))!.key)).toMatchObject({
				kind: 'one',
				option: { id: 'p1' }
			});
		});

		it('a "|" in the Group cell breaks the match key, so an existing person re-imports as a new person', () => {
			const home = group('g', 'S1|S4');
			const existing = person('p1', home);
			const row = exportedImportRow(existing, [home]);
			const personnelImport = personMatchReference([existing]);
			expect(personnelImport.find(personnelImport.key(row)!.key)).toEqual({ kind: 'none' });
			const trainingImport = rosterPersonReference([existing]);
			expect(trainingImport.find(trainingImport.key(row)!.key)).toEqual({ kind: 'none' });

			const slash = group('g', 'S1/S4');
			const reference = personMatchReference([person('p1', slash)]);
			expect(reference.find(reference.key(exportedImportRow(person('p1', slash), [slash]))!.key).kind).toBe('one');
		});

		it('the personnel import reads the surname "Ab Rahman" as rank AB (Airman Basic) and last name "Rahman"', () => {
			expect(lastFirstSplitter(BUILT_IN_RANK_CATALOG).split('Ab Rahman, Ali')).toEqual({
				rank: 'Ab',
				lastName: 'Rahman',
				firstName: 'Ali'
			});
			expect(lastFirstSplitter().split('Ab Rahman, Ali')).toEqual({ lastName: 'Ab Rahman', firstName: 'Ali' });
		});

		it('a re-import file written by join drops a first name ending in a single letter and moves text after a comma in a last name', () => {
			const splitter = lastFirstSplitter(BUILT_IN_RANK_CATALOG);
			const middle = splitter.join!({ rank: 'SGT', lastName: 'Garcia', firstName: 'Mary J' });
			expect(splitter.split(middle)).toEqual({ rank: 'SGT', lastName: 'Garcia', firstName: 'Mary' });
			const suffix = splitter.join!({ rank: 'SGT', lastName: 'Smith, Jr.', firstName: 'John' });
			expect(splitter.split(suffix)).toEqual({ rank: 'SGT', lastName: 'Smith', firstName: 'Jr., John' });
		});
	});
});
