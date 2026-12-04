import { projectOnboardingTrainingSteps, type PersonnelOnboarding } from '$features/onboarding/contracts';
import type { DashboardPageData } from '../contracts';

export function projectTrainingSteps(
	page: Pick<DashboardPageData, 'trainingSummary' | 'onboardingTrainingCompletions'>
): (packet: PersonnelOnboarding) => PersonnelOnboarding {
	if (!page.trainingSummary) return (packet) => packet;
	const completions = new Set(page.onboardingTrainingCompletions);
	return (packet) =>
		projectOnboardingTrainingSteps(packet, (trainingTypeId) =>
			completions.has(`${packet.personnelId}-${trainingTypeId}`)
		);
}
