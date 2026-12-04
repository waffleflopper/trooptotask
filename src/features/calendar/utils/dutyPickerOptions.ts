import type { AssignmentType, RosterDay, StatusType } from '$features/calendar/contracts';
import { buildGroupTree, type Group, type Personnel } from '$features/personnel/contracts';
import { coveringLabel, type DutyAvailabilityIndex } from './dutyReadModel';
import { effectLabel } from './plannerRosters';

export type AssigneeChoice =
	| { readonly kind: 'group'; readonly id: string; readonly label: string }
	| { readonly kind: 'personnel'; readonly id: string; readonly label: string; readonly prefix: string };

export type DutyPickerOption =
	| { readonly kind: 'group'; readonly id: string; readonly label: string; readonly current: boolean }
	| {
			readonly kind: 'personnel';
			readonly id: string;
			readonly label: string;
			readonly prefix: string;
			readonly current: boolean;
			readonly unavailable?: string;
			readonly count?: number;
			readonly offRoster: boolean;
			readonly countUnavailable?: true;
	  };

export interface DutyPickerInput {
	type: AssignmentType;
	dateKey: string;
	personnel: readonly Personnel[];
	groups: readonly Group[];
	availabilityByPerson: DutyAvailabilityIndex;
	statusTypes: readonly StatusType[];
	roster?: RosterDay;
	unreadRoster?: 'loading' | 'error';
	currentAssigneeId?: string;
}

export function eligibleAssignees(
	type: AssignmentType,
	personnel: readonly Personnel[],
	groups: readonly Group[]
): AssigneeChoice[] {
	if (type.assignTo === 'group') {
		const tree = buildGroupTree(groups);
		return groups
			.map((group) => ({ kind: 'group' as const, id: group.id, label: tree.label(group.id) }))
			.sort((a, b) => a.label.localeCompare(b.label) || compareIds(a.id, b.id));
	}
	return notExcused(type, personnel).map(personChoice);
}

export function dutyPickerOptions(input: DutyPickerInput): DutyPickerOption[] {
	const isCurrent = (id: string) => id === input.currentAssigneeId;
	if (input.type.assignTo === 'group') {
		return eligibleAssignees(input.type, input.personnel, input.groups).flatMap((choice) =>
			choice.kind === 'group' ? [{ ...choice, current: isCurrent(choice.id) }] : []
		);
	}

	const statusName = new Map(input.statusTypes.map((status) => [status.id, status.name]));
	const stillAvailable = new Set(
		input.statusTypes.filter((status) => status.rosterEffect === 'available').map((status) => status.id)
	);
	const covering = (personId: string) =>
		coveringLabel(input.availabilityByPerson.get(personId), input.dateKey, statusName, stillAvailable);

	if (input.unreadRoster === 'loading') return [];

	const roster = input.roster;
	if (!roster || (roster.track === null && 'formStartsOn' in roster)) {
		return notExcused(input.type, input.personnel).map((person) => ({
			...personChoice(person),
			current: isCurrent(person.id),
			unavailable: covering(person.id),
			offRoster: false,
			...(input.unreadRoster === 'error' && { countUnavailable: true as const })
		}));
	}

	const personById = new Map(input.personnel.map((person) => [person.id, person]));
	const entries =
		roster.track === null
			? roster.pool.map((personId) => ({ personId, count: undefined, unavailable: covering(personId) }))
			: roster.standing.map(({ personId, count, effect }) => ({
					personId,
					count,
					unavailable: effect ? effectLabel(effect) : undefined
				}));
	const pool: DutyPickerOption[] = entries.flatMap(({ personId, count, unavailable }) => {
		const person = personById.get(personId);
		if (!person) return [];
		return [{ ...personChoice(person), current: isCurrent(person.id), unavailable, count, offRoster: false }];
	});
	const inPool = new Set(entries.map((entry) => entry.personId));
	const others = notExcused(
		input.type,
		input.personnel.filter((person) => !inPool.has(person.id))
	).map(
		(person): DutyPickerOption => ({
			...personChoice(person),
			current: isCurrent(person.id),
			unavailable: covering(person.id),
			offRoster: true
		})
	);
	return [...pool, ...others];
}

export type BeforeRosterForm = { saving: 'counts' | 'moves-start' | 'ignored'; formStartsOn: string };

export function beforeRosterForm(day: RosterDay | null | undefined): BeforeRosterForm | undefined {
	if (!day || !('formStartsOn' in day) || day.formStartsOn === undefined) return undefined;
	const saving = day.track !== null ? 'counts' : day.movesStart ? 'moves-start' : 'ignored';
	return { saving, formStartsOn: day.formStartsOn };
}

export function dutySearchScore(_value: string, search: string, keywords: readonly string[] = []): 1 | 0 {
	const haystack = keywords.join(' ').toLowerCase();
	return search
		.toLowerCase()
		.split(/\s+/)
		.filter(Boolean)
		.every((word) => haystack.includes(word))
		? 1
		: 0;
}

function notExcused(type: AssignmentType, personnel: readonly Personnel[]): Personnel[] {
	const excused = new Set(type.excusals.map(({ personId }) => personId));
	return byName(personnel.filter((person) => !excused.has(person.id)));
}

function byName(personnel: readonly Personnel[]): Personnel[] {
	return [...personnel].sort(
		(a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName) || compareIds(a.id, b.id)
	);
}

function personChoice(person: Personnel): Extract<AssigneeChoice, { kind: 'personnel' }> {
	return { kind: 'personnel', id: person.id, label: `${person.lastName}, ${person.firstName}`, prefix: person.rank };
}

function compareIds(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}
