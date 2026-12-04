import type { Personnel } from '$features/personnel/contracts';
import type { TrainingCompletionFacts, TrainingRequirementFacts, TrainingStatus } from '../training.types';
import { getTrainingStatus } from './trainingStatus';

export interface RecordClassCandidate {
	person: Personnel;
	statusLabel: string | null;
	checked: boolean;
}

export interface RecordClassGroupFilter {
	options: readonly { value: string; label: string }[];
	initial: string;
	personnelIdsIn: (groupId: string) => ReadonlySet<string>;
}

const CLASS_LISTING: Partial<Record<TrainingStatus, { checked: boolean }>> = {
	expired: { checked: true },
	'warning-orange': { checked: true },
	'warning-yellow': { checked: true },
	'not-completed': { checked: true },
	current: { checked: false }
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
		const listing = CLASS_LISTING[status.status];
		return listing ? [{ person, statusLabel: status.label, checked: listing.checked }] : [];
	});
}
