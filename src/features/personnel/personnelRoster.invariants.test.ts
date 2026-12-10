import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import type { Group } from '$features/personnel/group.types';
import { groupExportPath, resolveGroupPath } from '$features/personnel/groupPath';
import { canMoveUnder } from '$features/personnel/groupStructure';
import { buildGroupTree, groupRows } from '$features/personnel/groupTree';
import { lastFirstSplitter } from '$features/personnel/import/personnelImportColumns';
import { normalizeName, personNameKey, rosterPersonReference } from '$features/personnel/import/personMatching';
import { groupReference, personMatchReference } from '$features/personnel/import/personnelReferences';
import type { Personnel } from '$features/personnel/personnel.types';
import { BUILT_IN_RANK_CATALOG } from '$features/personnel/rankCatalog';
import { nestRosterBands } from '$features/personnel/rosterBands';
import { rosterExportRows } from '$features/personnel/rosterExport';
import { createRosterReadModel, type RosterStatus } from '$features/personnel/rosterReadModel';
import { personFullName } from '$lib/domain/personName';

vi.mock('$app/navigation', () => ({ invalidate: vi.fn(async () => {}) }));

const GROUP_NAMES = ['HQ', 'hq', 'Ops', 'S1|S4', '1st Platoon', '1st Squad', 'Alpha Team', 'A Team', 'A  Team'];
const LAST_NAMES = ['Garcia', 'García', 'garcia', 'Ab Rahman', 'Van Der Berg', "O'Brien", 'Li'];
const FIRST_NAMES = ['Luis', 'Ann', 'Mary', 'Jo Ann'];
const CODES = BUILT_IN_RANK_CATALOG.map((entry) => entry.code);

function groupForestWithSchemaConstraints(names: readonly string[]) {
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
		.tuple(groupForestWithSchemaConstraints(GROUP_NAMES), fc.array(spec, { maxLength: 15 }))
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

const testGroup = (id: string, name: string, parentId: string | null = null, depth: Group['depth'] = 1): Group => ({
	id,
	name,
	sortOrder: 0,
	parentId,
	depth
});
const testPerson = (id: string, home: Group): Personnel => ({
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
				fc.property(
					groupForestWithSchemaConstraints(GROUP_NAMES),
					fc.nat(),
					fc.option(fc.nat(), { nil: null }),
					(groups, pick, parentPick) => {
						if (groups.length === 0) return;
						const group = groups[pick % groups.length];
						const parentId = parentPick === null ? null : groups[parentPick % groups.length].id;
						const moved = groups.map((g) => (g.id === group.id ? { ...g, parentId } : g));
						const after = buildGroupTree(moved);
						const acyclic = after.ordered.length === moved.length;
						const shallow = after.ordered.every((node) => node.level < 3);
						const valid = group.parentId !== parentId && acyclic && shallow;
						expect(canMoveUnder(buildGroupTree(groups), group.id, parentId)).toBe(valid);
					}
				)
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
		it('every exported group path re-imports as its own group, whatever the names and their letter case', () => {
			fc.assert(
				fc.property(groupForestWithSchemaConstraints(GROUP_NAMES), (groups) => {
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

		it('a group path typed in another letter case or spacing finds the one group that answers to it', () => {
			fc.assert(
				fc.property(groupForestWithSchemaConstraints(GROUP_NAMES), (groups) => {
					const tree = buildGroupTree(groups);
					const reference = groupReference(groups, { canCreate: false, allowUnassigned: true });
					for (const group of groups) {
						const typed = ` ${groupExportPath(tree, group.id).toUpperCase().replace(/ \/ /g, '  /  ')} `;
						const answering = groups.filter(
							(other) => normalizeName(groupExportPath(tree, other.id)) === normalizeName(typed)
						);
						if (answering.length !== 1) continue;
						const key = reference.key({ groupName: typed })!.key;
						expect(reference.find(key)).toMatchObject({ kind: 'one', option: { id: answering[0].id } });
					}
				})
			);
		});

		it('an exported active person re-imports as that active person, never as an archived one, when no one else on the roster shares their name and group', () => {
			fc.assert(
				fc.property(rosterOf(personSpec), ({ groups, people }) => {
					const active = people.filter((person) => !person.archivedAt);
					const archived = people.filter((person) => person.archivedAt);
					const personnelImport = personMatchReference(active, [], archived, groups);
					const rosterImport = rosterPersonReference(active, [], groups);
					const nameKey = (p: Personnel) => personNameKey(p.lastName, p.firstName);
					for (const person of active) {
						const row = exportedImportRow(person, groups);
						const sameName = active.filter((other) => nameKey(other) === nameKey(person));
						const sameGroup = sameName.filter((other) => other.groupId === person.groupId);
						if (sameName.length !== 1 && !(person.groupId !== null && sameGroup.length === 1)) continue;
						expect(personnelImport.find(personnelImport.key(row)!.key)).toMatchObject({
							kind: 'one',
							option: { value: { kind: 'person', person, archived: false, by: 'name' } }
						});
						expect(rosterImport.find(rosterImport.key(row)!.key)).toMatchObject({
							kind: 'one',
							option: { id: person.id }
						});
					}
				})
			);
		});

		it('a top-level group and a sub-group of the same name each re-import as themselves', () => {
			const groups = [testGroup('hq', 'HQ'), testGroup('co', 'A Company'), testGroup('co-hq', 'HQ', 'co', 2)];
			const tree = buildGroupTree(groups);
			const reference = groupReference(groups, { canCreate: false, allowUnassigned: true });
			for (const [id, path] of [
				['hq', 'HQ'],
				['co-hq', 'A Company / HQ']
			]) {
				expect(groupExportPath(tree, id)).toBe(path);
				expect(reference.find(reference.key({ groupName: path })!.key)).toMatchObject({ kind: 'one', option: { id } });
			}
			expect(resolveGroupPath(tree, 'a company / hq')).toEqual({ kind: 'found', id: 'co-hq' });
		});

		it('sibling groups that differ only in letter case or inner spacing each re-import as themselves, and a path typed a third way asks which', () => {
			for (const [first, second, third] of [
				['HQ', 'hq', 'Hq'],
				['A  Team', 'A Team', 'A   Team']
			]) {
				const groups = [testGroup('a', first), testGroup('b', second)];
				const tree = buildGroupTree(groups);
				const reference = groupReference(groups, { canCreate: false, allowUnassigned: true });
				for (const id of ['a', 'b']) {
					const path = groupExportPath(tree, id);
					expect(reference.find(reference.key({ groupName: path })!.key)).toMatchObject({
						kind: 'one',
						option: { id }
					});
				}
				expect(reference.find(reference.key({ groupName: third })!.key).kind).toBe('many');
			}
		});

		it('two people with one name in different groups are told apart by the exported Group column, in sub-groups too', () => {
			const platoon = testGroup('plt', '1st Platoon');
			const squads = [testGroup('sq1', '1st Squad', 'plt', 2), testGroup('sq2', '2nd Squad', 'plt', 2)];
			const roots = [testGroup('r1', 'Ops'), testGroup('r2', 'HQ')];
			const spaced = [testGroup('s2', 'A  Team'), testGroup('s1', 'A Team')];
			for (const homes of [squads, roots, spaced]) {
				const groups = [platoon, ...squads, ...roots, ...spaced];
				const people = [testPerson('p1', homes[0]), testPerson('p2', homes[1])];
				const personnelImport = personMatchReference(people, [], [], groups);
				const rosterImport = rosterPersonReference(people, [], groups);
				for (const existing of people) {
					const row = exportedImportRow(existing, groups);
					expect(personnelImport.find(personnelImport.key(row)!.key)).toMatchObject({
						kind: 'one',
						option: { id: existing.id }
					});
					expect(rosterImport.find(rosterImport.key(row)!.key)).toMatchObject({
						kind: 'one',
						option: { id: existing.id }
					});
				}
			}
		});

		it('a group name holding "|" or other key punctuation re-imports its people as the same people, never as new ones', () => {
			for (const name of ['S1|S4', 'S1/S4', '["a","b"]', 'a","b']) {
				const home = testGroup('g', name);
				const existing = testPerson('p1', home);
				const row = exportedImportRow(existing, [home]);
				const personnelImport = personMatchReference([existing], [], [], [home]);
				expect(personnelImport.find(personnelImport.key(row)!.key).kind).toBe('one');
				const rosterImport = rosterPersonReference([existing], [], [home]);
				expect(rosterImport.find(rosterImport.key(row)!.key).kind).toBe('one');
			}
		});

		it('names holding "|" do not run into each other in the match key', () => {
			const home = testGroup('g', 'HQ');
			const people = [
				{ ...testPerson('p1', home), lastName: 'A|B', firstName: 'C' },
				{ ...testPerson('p2', home), lastName: 'A', firstName: 'B|C' }
			];
			const reference = personMatchReference(people, [], [], [home]);
			for (const existing of people) {
				const row = exportedImportRow(existing, [home]);
				expect(reference.find(reference.key(row)!.key)).toMatchObject({ kind: 'one', option: { id: existing.id } });
			}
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
		it('an exported person with no Group is not told apart from a namesake of the same rank in a Group', () => {
			const alpha = testGroup('alpha', 'Alpha');
			const grouped = testPerson('grouped', alpha);
			const loose: Personnel = { ...testPerson('loose', alpha), groupId: null, groupName: '' };
			const row = exportedImportRow(loose, [alpha]);
			expect(row.groupName).toBe('');
			const personnelImport = personMatchReference([grouped, loose], [], [], [alpha]);
			expect(personnelImport.find(personnelImport.key(row)!.key)).toMatchObject({
				kind: 'many',
				candidates: [{ id: 'grouped' }, { id: 'loose' }, { id: 'new' }]
			});
			const rosterImport = rosterPersonReference([grouped, loose], [], [alpha]);
			expect(rosterImport.find(rosterImport.key(row)!.key)).toMatchObject({
				kind: 'many',
				candidates: [{ id: 'grouped' }, { id: 'loose' }]
			});
		});

		it('the personnel import reads the surname "Ab Rahman" whole when the file has its own Rank column, and as rank AB without one', () => {
			const splitter = lastFirstSplitter(BUILT_IN_RANK_CATALOG);
			expect(splitter.split('Ab Rahman, Ali', new Set(['rank']))).toEqual({ lastName: 'Ab Rahman', firstName: 'Ali' });
			expect(splitter.split('Ab Rahman, Ali', new Set(['lastName']))).toEqual({
				rank: 'Ab',
				lastName: 'Rahman',
				firstName: 'Ali'
			});
			expect(splitter.split('Ab Rahman, Ali')).toEqual({ rank: 'Ab', lastName: 'Rahman', firstName: 'Ali' });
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
