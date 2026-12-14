import { buildGroupTree, type Group, type Personnel } from '$features/personnel/contracts';
import type { TrainingType, TrainingCompletionFacts } from '../training.types';
import { groupDueSoon, isDueSoon, type DueSoonSource, type TrainingDueSoon } from './dueSoon';
import { getReadinessStatus, isReadyToday } from './trainingStatus';
import { readiness } from './trainingBriefing';

export interface ExpiredTrainingType {
	trainingTypeId: string;
	personnelIds: string[];
	maxDaysLate: number;
}

export interface TrainingSummary {
	current: number;
	expired: number;
	missing: number;
	dueSoonCount: number;
	dueSoonPersonnelCount: number;
	byGroup: { groupId: string; current: number; applicable: number }[];
	expiredByType: ExpiredTrainingType[];
	dueSoonByType: TrainingDueSoon[];
}

export function buildTrainingSummary(
	trainings: TrainingCompletionFacts[],
	personnel: Personnel[],
	trainingTypes: TrainingType[],
	asOf: string
): TrainingSummary {
	const records = new Map(trainings.map((record) => [`${record.personnelId}-${record.trainingTypeId}`, record]));
	const groups = new Map<string, TrainingSummary['byGroup'][number]>();
	const warnings: DueSoonSource[] = [];
	const lapses: { typeId: string; personId: string; daysLate: number }[] = [];
	let current = 0;
	let missing = 0;
	let dueSoonPersonnelCount = 0;

	for (const person of personnel) {
		let ready = 0;
		let applicable = 0;
		let hasWarning = false;
		for (const type of trainingTypes) {
			const training = records.get(`${person.id}-${type.id}`);
			const statusInfo = getReadinessStatus(training, type, person, asOf);
			const { status } = statusInfo;
			if (status === 'exempt' || status === 'not-required') continue;
			applicable++;
			if (isReadyToday(status)) {
				ready++;
				if (isDueSoon(status)) {
					hasWarning = true;
					warnings.push({ person, type, statusInfo });
				}
			} else if (status === 'expired') {
				lapses.push({ typeId: type.id, personId: person.id, daysLate: -(statusInfo.daysUntilExpiration ?? 0) });
			} else missing++;
		}
		current += ready;
		if (hasWarning) dueSoonPersonnelCount++;
		const groupId = person.groupId;
		if (!groupId || !applicable) continue;
		const group = groups.get(groupId) ?? { groupId, current: 0, applicable: 0 };
		group.current += ready;
		group.applicable += applicable;
		groups.set(groupId, group);
	}

	const expiredByType = new Map<string, ExpiredTrainingType>();
	for (const { typeId, personId, daysLate } of lapses.sort((a, b) => b.daysLate - a.daysLate)) {
		const expired = expiredByType.get(typeId) ?? { trainingTypeId: typeId, personnelIds: [], maxDaysLate: daysLate };
		expired.personnelIds.push(personId);
		expiredByType.set(typeId, expired);
	}
	return {
		current,
		missing,
		expired: lapses.length,
		byGroup: [...groups.values()],
		dueSoonCount: warnings.length,
		dueSoonPersonnelCount,
		expiredByType: [...expiredByType.values()],
		dueSoonByType: groupDueSoon(warnings)
	};
}

export function dashboardTrainingReadiness(summary: TrainingSummary, groups: readonly Group[], goal: number) {
	const { current, missing, expired, byGroup } = summary;
	const overall = readiness(current, current + missing + expired, goal);
	if (byGroup.length < 2 || overall.percent === 100) return { ...overall, lowest: null };
	const tree = buildGroupTree(groups);
	const totals = new Map<string, { name: string; current: number; applicable: number }>();
	for (const group of byGroup) {
		const root = tree.rootOf(group.groupId);
		if (!root || !group.applicable) continue;
		const total = totals.get(root.id) ?? { name: tree.label(root.id), current: 0, applicable: 0 };
		total.current += group.current;
		total.applicable += group.applicable;
		totals.set(root.id, total);
	}
	if (totals.size < 2) return { ...overall, lowest: null };
	const lowest = tree.roots
		.flatMap((root) => totals.get(root.id) ?? [])
		.reduce((a, b) => (a.current * b.applicable <= b.current * a.applicable ? a : b));
	const { percent } = readiness(lowest.current, lowest.applicable, goal);
	return { ...overall, lowest: percent === 100 ? null : { name: lowest.name, percent } };
}
