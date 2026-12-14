import type { TrainingCompletionFacts, DashboardTrainingSummary, DashboardTrainingSummaryInput } from '../contracts';
import { buildTrainingSummary } from '../utils/trainingSummary';
import { listTrainingReadinessCompletions } from './trainingCompletionRead.server';
import type { TrainingCompletionReadContext } from './trainingCompletionPorts.server';

export async function fetchDashboardTrainingSummary(
	ctx: TrainingCompletionReadContext,
	input: DashboardTrainingSummaryInput
): Promise<DashboardTrainingSummary> {
	const { onboardingPersonnelIds, personnel, trainingTypes, options = {}, asOf } = input;
	const summaryPeople = options.groupId ? personnel.filter((person) => person.groupId === options.groupId) : personnel;
	const summaryTypeIdsWithoutOnboarding =
		onboardingPersonnelIds.length === 0 ? trainingTypes.map((type) => type.id) : undefined;
	const trainings = await listTrainingReadinessCompletions(ctx, {
		personnelIds: [...summaryPeople.map((person) => person.id), ...onboardingPersonnelIds],
		trainingTypeIds: summaryTypeIdsWithoutOnboarding
	});

	return {
		trainingSummary: buildTrainingSummary(trainings, summaryPeople, trainingTypes, asOf),
		onboardingTrainingCompletions: buildOnboardingTrainingCompletions(trainings, onboardingPersonnelIds)
	};
}

function buildOnboardingTrainingCompletions(trainings: TrainingCompletionFacts[], personnelIds: string[]): Set<string> {
	if (personnelIds.length === 0) return new Set();

	const requestedIds = new Set(personnelIds);
	return new Set(
		trainings.filter((t) => requestedIds.has(t.personnelId)).map((t) => `${t.personnelId}-${t.trainingTypeId}`)
	);
}
