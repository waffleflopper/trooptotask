import type { ConfirmedChangesByTab } from '$lib/stores/core';
import type { LaneSnapshot } from '$lib/utils/laneSnapshot';
import { fetchOnboardingBootstrap } from './onboardingQuery.server';
import {
	ONBOARDING_WORKSPACE_LANE_KEY,
	type OnboardingBootstrapMode,
	type OnboardingWorkspaceData,
	type OnboardingTemplatesSnapshot,
	type OnboardingWorkspaceHydration,
	type OnboardingWorkspaceResult
} from '../contracts';

export interface OnboardingWorkspaceBootstrapOptions {
	mode?: OnboardingBootstrapMode;
	today?: string;
	confirmedChangesByTab?: ConfirmedChangesByTab;
}

function laneSnapshot<V>(items: V): LaneSnapshot<V> {
	return { snapshotKey: `resolved:${crypto.randomUUID()}`, items };
}

function createOnboardingWorkspaceHydration(
	orgId: string,
	data: OnboardingWorkspaceData,
	confirmedChangesByTab: ConfirmedChangesByTab = {}
): OnboardingWorkspaceHydration {
	return {
		orgId,
		confirmedChangesByTab,
		personnel: laneSnapshot(data.personnel),
		groups: laneSnapshot(data.groups),
		trainingTypes: laneSnapshot(data.trainingTypes),
		onboardingTemplates: laneSnapshot<OnboardingTemplatesSnapshot>({
			templates: data.onboardingTemplates,
			steps: data.onboardingTemplateSteps
		}),
		onboardings: laneSnapshot(data.onboardings)
	};
}

export async function fetchOnboardingWorkspace(
	ctx: Parameters<typeof fetchOnboardingBootstrap>[0],
	options: OnboardingWorkspaceBootstrapOptions = {}
): Promise<OnboardingWorkspaceResult> {
	const data = await fetchOnboardingBootstrap(ctx, options);
	return {
		laneKey: ONBOARDING_WORKSPACE_LANE_KEY,
		data,
		hydration: createOnboardingWorkspaceHydration(ctx.auth.orgId, data, options.confirmedChangesByTab)
	};
}
