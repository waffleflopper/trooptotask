import type { Personnel } from '$features/personnel/contracts';
import type { TrainingCompletionFacts, TrainingRequirementFacts, TrainingStatus } from '../training.types';
import { getTrainingStatus } from './trainingStatus';

export interface RecordClassCandidate {
	person: Personnel;
	statusLabel: string | null;
	needsClass: boolean;
}

export interface RecordClassGroupFilter {
	options: readonly { value: string; label: string }[];
	initial: string;
	personnelIdsIn: (groupId: string) => ReadonlySet<string>;
}

const NEEDS_CLASS: Partial<Record<TrainingStatus, boolean>> = {
	expired: true,
	'warning-orange': true,
	'warning-yellow': true,
	'not-completed': true,
	current: false
};

export function recordClassCandidates(
	type: TrainingRequirementFacts,
	personnel: readonly Personnel[],
	trainings: readonly TrainingCompletionFacts[],
	asOf: string
): RecordClassCandidate[] {
	const records = new Map(
		trainings.filter((record) => record.trainingTypeId === type.id).map((record) => [record.personnelId, record])
	);
	return personnel.flatMap((person) => {
		const status = getTrainingStatus(records.get(person.id), type, person, asOf);
		const needsClass = NEEDS_CLASS[status.status];
		return needsClass === undefined ? [] : [{ person, statusLabel: status.label, needsClass }];
	});
}
