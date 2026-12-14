import type { Personnel } from '$features/personnel/contracts';
import type { TrainingCompletionFacts, TrainingStatus, TrainingType } from '../training.types';
import { getDelinquentTrainings, type DelinquentTraining, type TrainingStatusInfo } from './trainingStatus';

export interface TrainingDueSoonPerson {
	personnelId: string;
	daysLeft: number;
	status: 'warning-orange' | 'warning-yellow';
}

export interface TrainingDueSoon {
	trainingTypeId: string;
	people: readonly TrainingDueSoonPerson[];
}

export function isDueSoon(status: TrainingStatus): status is TrainingDueSoonPerson['status'] {
	return status === 'warning-orange' || status === 'warning-yellow';
}

export type DueSoonSource = Pick<DelinquentTraining, 'person' | 'type'> & { statusInfo: TrainingStatusInfo };

export function groupDueSoon(entries: Iterable<DueSoonSource>): TrainingDueSoon[] {
	const byType = new Map<string, { name: string; people: TrainingDueSoonPerson[] }>();
	for (const { person, type, statusInfo } of entries) {
		const { status, daysUntilExpiration: daysLeft } = statusInfo;
		if (!isDueSoon(status) || daysLeft === null) continue;
		const group = byType.get(type.id) ?? { name: type.name, people: [] };
		group.people.push({ personnelId: person.id, daysLeft, status });
		byType.set(type.id, group);
	}
	return [...byType]
		.map(([trainingTypeId, { name, people }]) => ({
			trainingTypeId,
			name,
			people: people.sort((a, b) => a.daysLeft - b.daysLeft)
		}))
		.sort((a, b) => a.people[0].daysLeft - b.people[0].daysLeft || a.name.localeCompare(b.name))
		.map(({ trainingTypeId, people }) => ({ trainingTypeId, people }));
}

export function dueSoonByType(
	personnel: Personnel[],
	types: TrainingType[],
	trainings: TrainingCompletionFacts[],
	asOf: string
): TrainingDueSoon[] {
	return groupDueSoon(getDelinquentTrainings(personnel, types, trainings, { asOf, includeNotCompleted: false }));
}
