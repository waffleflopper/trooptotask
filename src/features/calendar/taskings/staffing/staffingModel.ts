import { z } from 'zod';
import type { GroupTree } from '$features/personnel/contracts';
import { uuidSchema } from '$lib/utils/inputSchemas';
import { TASKING_STAFFING_MAX, type StaffingCount, type Tasking, type TaskingResponsibility } from '../taskingModel';

export type { NamedPeople, StaffingCount } from '../taskingModel';

export interface TaskingPick {
	personnelId: string;
	rank: string;
	firstName: string;
	lastName: string;
	groupId: string | null;
	mos: string;
	clinicRole: string;
	archived: boolean;
	selectedAt: string;
	reviewSince: string | null;
}

export interface AvailabilityCoverage {
	checked: number;
	uncovered: number;
}

export const NO_STAFFING: StaffingCount = { picked: 0, needsReview: 0, outsideScope: 0 };

export interface TaskingStaffing extends StaffingCount {
	revision: number;
	picks: TaskingPick[];
}

export type PickReview = 'archived' | 'left_group' | 'eligible_again';

export function pickReview(
	pick: TaskingPick,
	responsibility: TaskingResponsibility,
	tree: GroupTree
): PickReview | null {
	if (pick.reviewSince === null) return null;
	if (pick.archived) return 'archived';
	if (!isCandidateFor(responsibility, pick, tree)) return 'left_group';
	return 'eligible_again';
}

export interface StaffingCandidate {
	personnelId: string;
	rank: string;
	firstName: string;
	lastName: string;
	groupId: string | null;
	mos: string;
	clinicRole: string;
}

export function isCandidateFor(
	responsibility: TaskingResponsibility,
	person: { groupId: string | null },
	tree: GroupTree
): boolean {
	return responsibility.kind === 'organization' || tree.contains(responsibility.groupId, person.groupId);
}

export type StaffingAdvisory =
	| {
			kind: 'availability';
			label: string;
			startsOn: string;
			endsOn: string;
			isConflict: boolean;
			overlapDays: number;
			executionDays: number;
	  }
	| { kind: 'tasking'; taskingId: string; title: string; startsOn: string; endsOn: string }
	| { kind: 'committed_elsewhere' };

export type StaffingAdvisories =
	| { kind: 'no_execution' }
	| { kind: 'failed' }
	| { kind: 'loaded'; byPerson: Record<string, StaffingAdvisory[]> };

export interface StaffingPicker {
	tasking: Pick<Tasking, 'requirement' | 'execution'>;
	staffing: TaskingStaffing;
	candidates: StaffingCandidate[];
	advisories: StaffingAdvisories;
	states: Record<string, StaffingPersonState>;
}

export const personName = (person: Pick<TaskingPick, 'rank' | 'firstName' | 'lastName'>) =>
	[person.rank, `${person.lastName}, ${person.firstName}`].filter(Boolean).join(' ');

export const shortPersonName = (person: Pick<TaskingPick, 'rank' | 'lastName'>) =>
	[person.rank, person.lastName].filter(Boolean).join(' ');

export function staffingLabel(picked: number, required: number | null): string | null {
	if (required !== null) return `${picked} of ${required} picked`;
	return picked > 0 ? `${picked} picked` : null;
}

export const outsideScopeLabel = (count: number) => `${count} ${count === 1 ? 'person' : 'people'} outside your Groups`;

export interface PickerRow extends StaffingCandidate {
	review: PickReview | null;
}

export function pickerRows(
	picker: StaffingPicker,
	responsibility: TaskingResponsibility,
	tree: GroupTree
): PickerRow[] {
	const rows = new Map<string, PickerRow>();
	for (const pick of picker.staffing.picks)
		rows.set(pick.personnelId, {
			personnelId: pick.personnelId,
			rank: pick.rank,
			firstName: pick.firstName,
			lastName: pick.lastName,
			groupId: pick.groupId,
			mos: pick.mos,
			clinicRole: pick.clinicRole,
			review: pickReview(pick, responsibility, tree)
		});
	for (const candidate of picker.candidates)
		if (!rows.has(candidate.personnelId)) rows.set(candidate.personnelId, { ...candidate, review: null });
	return [...rows.values()].sort(
		(a, b) =>
			a.lastName.localeCompare(b.lastName) ||
			a.firstName.localeCompare(b.firstName) ||
			a.personnelId.localeCompare(b.personnelId)
	);
}

const uniqueIds = (ids: string[]) => new Set(ids).size === ids.length;

export const staffingSaveSchema = z
	.object({
		personnelIds: z.array(uuidSchema).max(TASKING_STAFFING_MAX).refine(uniqueIds, 'Pick each person once.'),
		keep: z.array(uuidSchema).max(TASKING_STAFFING_MAX).refine(uniqueIds, 'Keep each person once.'),
		removeOutsideScope: z.boolean(),
		expectedRevision: z.number().int().min(0)
	})
	.strict()
	.refine((input) => input.keep.every((id) => input.personnelIds.includes(id)), {
		path: ['keep'],
		message: 'Keep only people who stay picked.'
	});

export type StaffingSave = z.output<typeof staffingSaveSchema>;

export type StaffingSaveOutcome = { outcome: 'saved' | 'unchanged' | 'conflict'; revision: number };

export type StaffingSaveResult = StaffingSaveOutcome & { staffing: TaskingStaffing };

export interface StaffingDraft {
	personnelIds: string[];
	keep: string[];
	removeOutsideScope: boolean;
}

export const draftOf = (staffing: TaskingStaffing): StaffingDraft => ({
	personnelIds: staffing.picks.map((pick) => pick.personnelId),
	keep: [],
	removeOutsideScope: false
});

export type StaffingPersonState =
	| { kind: 'unknown'; reason: 'failed' | 'no_execution' }
	| { kind: 'clear' }
	| { kind: 'conflict'; availability: Extract<StaffingAdvisory, { kind: 'availability' }>[] }
	| { kind: 'committed_elsewhere'; commitments: Exclude<StaffingAdvisory, { kind: 'availability' }>[] };

export function staffingPersonState(personnelId: string, advisories: StaffingAdvisories): StaffingPersonState {
	if (advisories.kind !== 'loaded') return { kind: 'unknown', reason: advisories.kind };
	const rows = advisories.byPerson[personnelId] ?? [];
	const availability = rows.filter(
		(row): row is Extract<StaffingAdvisory, { kind: 'availability' }> => row.kind === 'availability' && row.isConflict
	);
	if (availability.length > 0) return { kind: 'conflict', availability };
	const commitments = rows.filter((row) => row.kind !== 'availability');
	return commitments.length > 0 ? { kind: 'committed_elsewhere', commitments } : { kind: 'clear' };
}
