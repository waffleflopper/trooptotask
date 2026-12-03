import {
	createRequestTrainingBriefingContext,
	createRequestTrainingRosterContext
} from '$lib/server/adapters/featureRequestContexts.server';
import type { Cookies } from '@sveltejs/kit';
import { POLICY_ACTION_CATALOG } from '$lib/access/policyEvaluator';
import { loadWithContext } from '$lib/server/adapters/httpAdapter';
import { readConfirmedChangeCookies, type ConfirmedChangesByTab } from '$lib/stores/core';
import { createLaneSnapshot, settleWorkspaceDenial, type DeferredData } from '$lib/server/adapters/streamedWorkspace';
import {
	TRAINING_WORKSPACE_LANE_KEY,
	type TrainingWorkspaceData,
	type TrainingWorkspaceHydration,
	type TrainingWorkspaceRestricted,
	type TrainingWorkspaceResult
} from '$features/training/contracts';
import { fetchTrainingWorkspaceData } from '$features/training/index.server';
import { fail } from '$lib/errors';
import { viewerToday } from '$lib/server/viewerDay.server';
import { sanitizeErrorForLog } from '$lib/utils/logSanitize';

export interface TrainingWorkspaceRequestContext {
	locals: App.Locals;
	cookies: Cookies;
	orgId: string;
}
export interface TrainingWorkspaceRouteData {
	training: DeferredData<TrainingWorkspaceResult | TrainingWorkspaceRestricted>;
}

function createTrainingWorkspaceHydration(
	orgId: string,
	data: TrainingWorkspaceData,
	confirmedChangesByTab: ConfirmedChangesByTab
): TrainingWorkspaceHydration {
	const hydration: TrainingWorkspaceHydration = {
		orgId,
		confirmedChangesByTab,
		personnel: createLaneSnapshot(data.personnel),
		groups: createLaneSnapshot(data.groups),
		trainingTypes: createLaneSnapshot(data.trainingTypes),
		trainingViews: createLaneSnapshot(data.trainingViews),
		personnelTrainings: createLaneSnapshot(data.personnelTrainings),
		pinnedGroups: createLaneSnapshot(data.pinnedGroups)
	};
	if (data.rankCatalog) {
		hydration.rankCatalog = createLaneSnapshot(data.rankCatalog);
	}
	if (data.readiness) {
		hydration.readiness = createLaneSnapshot(data.readiness);
	}
	return hydration;
}

export async function streamTrainingWorkspaceBootstrap(
	context: TrainingWorkspaceRequestContext
): Promise<TrainingWorkspaceRouteData> {
	const readinessAsOf = viewerToday(context.cookies);
	const deferred = await loadWithContext(context.locals, context.cookies, context.orgId, {
		context: (request) => ({
			...createRequestTrainingRosterContext(request),
			organizationSettings: createRequestTrainingBriefingContext(request).organizationSettings
		}),
		policyAction: POLICY_ACTION_CATALOG.training.viewMatrix,
		policyResource: { kind: 'unscoped' },
		defer: true,
		fn: async (ctx) => {
			const data: TrainingWorkspaceData = {
				...fetchTrainingWorkspaceData(ctx, context.orgId),
				readiness: ctx.organizationSettings
					.findTrainingBriefingContext(ctx.auth.orgId)
					.then((organization) => {
						if (!organization) fail(404, 'Organization not found');
						return { readinessGoalPercent: organization.trainingReadinessGoalPercent, readinessAsOf };
					})
					.catch((error: unknown) => {
						console.error('[training-workspace] Failed to load readiness goal', {
							orgId: ctx.auth.orgId,
							error: sanitizeErrorForLog(error)
						});
						return { readinessGoalPercent: null, readinessAsOf };
					})
			};
			return {
				laneKey: TRAINING_WORKSPACE_LANE_KEY,
				data,
				hydration: createTrainingWorkspaceHydration(
					ctx.auth.orgId,
					data,
					readConfirmedChangeCookies(context.cookies.getAll())
				)
			} satisfies TrainingWorkspaceResult;
		}
	});

	return {
		training: { data: settleWorkspaceDenial(deferred.data, TRAINING_WORKSPACE_LANE_KEY) }
	};
}
