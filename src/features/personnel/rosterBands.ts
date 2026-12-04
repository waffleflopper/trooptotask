import type { Band, GroupTree } from './groupTree';
import { comparePersonnelByRankThenName } from './personnelRank';
import type { Personnel } from './personnel.types';
import type { PersonnelGroup } from './rosterReadModel';

export interface NestedRosterBand extends PersonnelGroup {
	level: number;
	name: string;
	people: Personnel[];
	pinnable: boolean;
}

const groupOf = (person: Personnel) => person.groupId;

export function nestRosterBands(
	tree: GroupTree,
	sections: readonly PersonnelGroup[],
	nested = true
): NestedRosterBand[] {
	const people = sections.flatMap((section) => section.personnel);
	if (!nested) people.sort(comparePersonnelByRankThenName);
	const out: NestedRosterBand[] = [];
	const visit = (band: Band<Personnel>): Personnel[] => {
		const { node } = band;
		const label = tree.label(node.id);
		const entry: NestedRosterBand = {
			groupId: node.id,
			group: label,
			name: node.level === 0 ? label : node.name,
			personnel: [...band.hq],
			level: node.level,
			people: [],
			pinnable: node.parentId === null
		};
		out.push(entry);
		entry.people = [...band.hq, ...band.children.flatMap(visit)];
		return entry.people;
	};
	tree.bands(people, groupOf, { nested }).forEach(visit);

	for (const section of sections) {
		if (section.groupId !== null && tree.node(section.groupId)) continue;
		out.push({
			...section,
			level: 0,
			name: section.group,
			people: section.personnel,
			pinnable: section.groupId !== null
		});
	}
	return out;
}
