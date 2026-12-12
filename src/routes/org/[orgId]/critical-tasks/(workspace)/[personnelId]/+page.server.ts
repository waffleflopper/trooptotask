import { createRequestCriticalTasksHistoryContext } from '$lib/server/adapters/criticalTaskRequestContexts.server';
import type { PageServerLoadEvent } from './$types';
import { loadWithContext } from '$lib/server/adapters/httpAdapter';
import { fetchCriticalTasksPersonnelHistory } from '$features/critical-tasks/index.server';
import type { CriticalTasksPersonnelHistoryData } from '$features/critical-tasks/contracts';
import { POLICY_ACTION_CATALOG } from '$lib/access/policyEvaluator';

type LoadWithContext = typeof loadWithContext;

export interface CriticalTasksPersonnelHistoryPageLoadDeps {
	loadWithContext?: LoadWithContext;
	fetchHistory?: (
		ctx: Parameters<typeof fetchCriticalTasksPersonnelHistory>[0],
		personnelId: string
	) => Promise<CriticalTasksPersonnelHistoryData>;
}

export function _createCriticalTasksPersonnelHistoryPageLoad(deps: CriticalTasksPersonnelHistoryPageLoadDeps = {}) {
	const loadWithContextFn = deps.loadWithContext ?? loadWithContext;
	const fetchHistoryFn = deps.fetchHistory ?? fetchCriticalTasksPersonnelHistory;

	return async ({ params, locals, cookies, depends }: PageServerLoadEvent) => {
		depends('app:critical-tasks-personnel-history');
		const { orgId, personnelId } = params;
		const criticalTasksPersonnelHistory = await loadWithContextFn(locals, cookies, orgId, {
			context: createRequestCriticalTasksHistoryContext,
			policyAction: POLICY_ACTION_CATALOG.criticalTasks.viewReadiness,
			policyResource: { kind: 'unscoped' },
			fn: (ctx) => fetchHistoryFn(ctx, personnelId)
		});
		const person = criticalTasksPersonnelHistory.personnel;
		const breadcrumbLabel = [person.rank, `${person.lastName}, ${person.firstName}`].filter(Boolean).join(' ');

		return {
			orgId,
			breadcrumbLabel,
			criticalTasksPersonnelHistory
		};
	};
}

export const load = _createCriticalTasksPersonnelHistoryPageLoad();
