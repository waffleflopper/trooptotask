import { personFullName } from '$lib/domain/personName';
import type { PersonnelLookup } from '$features/personnel/contracts';
import type { RatingSchemeEntry } from '../rating-scheme.types';
import { getRatingDueStatus } from './ratingScheme';

const NOT_SET_KEY = 'unassigned';

/** A named outside rater keys as `name:…`, so a name can never collide with the Not Set group. */
function keyOf(personId: string | null, name: string | null): string {
	return personId || (name ? `name:${name}` : NOT_SET_KEY);
}

export type GroupedSort = 'urgency' | 'seniorRaterAZ';

export interface RatingSchemeRaterGroup {
	key: string;
	label: string;
	external: boolean;
	entries: RatingSchemeEntry[];
}

export interface RatingSchemeSeniorRaterGroup {
	key: string;
	label: string;
	external: boolean;
	raterGroups: RatingSchemeRaterGroup[];
	entryCount: number;
	dueCounts: { overdue: number; 'due-30': number; 'due-60': number };
}

export function groupRatingSchemeEntries(
	entries: RatingSchemeEntry[],
	personnel: PersonnelLookup[],
	sort: GroupedSort,
	today: Date = new Date()
): RatingSchemeSeniorRaterGroup[] {
	const people = new Map(personnel.map((person) => [person.id, person]));
	const seniorRaters = new Map<
		string,
		{ group: RatingSchemeSeniorRaterGroup; raters: Map<string, RatingSchemeRaterGroup> }
	>();
	const earliestOpenEnd = new Map<RatingSchemeSeniorRaterGroup | RatingSchemeRaterGroup, string>();
	const sortName = new Map<RatingSchemeSeniorRaterGroup | RatingSchemeRaterGroup, string>();

	function label(personId: string | null, name: string | null): string {
		if (!personId) return name ?? 'Not Set';
		const person = people.get(personId);
		return person ? personFullName(person) : 'Unknown';
	}

	function nameWithoutRank(personId: string | null, name: string | null): string {
		const person = personId ? people.get(personId) : undefined;
		return person ? `${person.lastName}, ${person.firstName}` : label(personId, name);
	}

	for (const entry of entries) {
		const seniorKey = keyOf(entry.seniorRaterPersonId, entry.seniorRaterName);
		let senior = seniorRaters.get(seniorKey);
		if (!senior) {
			senior = {
				group: {
					key: seniorKey,
					label: label(entry.seniorRaterPersonId, entry.seniorRaterName),
					external: !entry.seniorRaterPersonId && !!entry.seniorRaterName,
					raterGroups: [],
					entryCount: 0,
					dueCounts: { overdue: 0, 'due-30': 0, 'due-60': 0 }
				},
				raters: new Map()
			};
			seniorRaters.set(seniorKey, senior);
			sortName.set(senior.group, nameWithoutRank(entry.seniorRaterPersonId, entry.seniorRaterName));
		}
		const raterKey = keyOf(entry.raterPersonId, entry.raterName);
		let rater = senior.raters.get(raterKey);
		if (!rater) {
			rater = {
				key: raterKey,
				label: label(entry.raterPersonId, entry.raterName),
				external: !entry.raterPersonId && !!entry.raterName,
				entries: []
			};
			senior.raters.set(raterKey, rater);
			sortName.set(rater, nameWithoutRank(entry.raterPersonId, entry.raterName));
			senior.group.raterGroups.push(rater);
		}
		rater.entries.push(entry);
		senior.group.entryCount++;
		const status =
			entry.archivedAt === null ? getRatingDueStatus(entry.ratingPeriodEnd, entry.workflowStatus, today) : 'completed';
		if (status === 'overdue' || status === 'due-30' || status === 'due-60') {
			senior.group.dueCounts[status]++;
		}
		if (status !== 'completed') {
			for (const group of [senior.group, rater]) {
				const previous = earliestOpenEnd.get(group);
				if (!previous || entry.ratingPeriodEnd < previous) earliestOpenEnd.set(group, entry.ratingPeriodEnd);
			}
		}
	}

	function compare(
		a: RatingSchemeSeniorRaterGroup | RatingSchemeRaterGroup,
		b: RatingSchemeSeniorRaterGroup | RatingSchemeRaterGroup
	): number {
		if (a.key === b.key) return 0;
		if (a.key === NOT_SET_KEY) return 1;
		if (b.key === NOT_SET_KEY) return -1;
		if (sort === 'urgency') {
			const aEnd = earliestOpenEnd.get(a);
			const bEnd = earliestOpenEnd.get(b);
			if (aEnd !== bEnd) {
				if (!aEnd) return 1;
				if (!bEnd) return -1;
				return aEnd.localeCompare(bEnd);
			}
		}
		return (sortName.get(a) ?? '').localeCompare(sortName.get(b) ?? '');
	}

	const groups = [...seniorRaters.values()].map(({ group }) => group);
	for (const senior of groups) {
		senior.raterGroups.sort(compare);
		for (const rater of senior.raterGroups) {
			rater.entries.sort((a, b) => a.ratingPeriodEnd.localeCompare(b.ratingPeriodEnd));
		}
	}
	return groups.sort(compare);
}
