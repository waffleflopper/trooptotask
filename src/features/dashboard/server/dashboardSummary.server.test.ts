import { describe, expect, it, vi } from 'vitest';
import type { DashboardBootstrap } from '../contracts';
import { fetchDashboardSummary, refreshDashboardSummary } from './dashboardSummary.server';
const { training, criticalTasks } = vi.hoisted(() => ({ training: vi.fn(), criticalTasks: vi.fn() }));
vi.mock('$features/training/index.server', () => ({ fetchDashboardTrainingSummary: training }));
vi.mock('$features/critical-tasks/index.server', () => ({ fetchCriticalTasksDashboardSummary: criticalTasks }));

const viewer = {
	auth: {
		capabilityMap: {
			calendar: 'view',
			personnel: 'view',
			training: 'view',
			criticalTasks: 'view',
			onboarding: 'view',
			ratingScheme: 'view'
		}
	},
	disabledFeatures: []
};

describe('Dashboard independent summary reads', () => {
	it('summarizes Training over active types only, on both the page load and a refresh', async () => {
		training.mockReset();
		training.mockResolvedValue({ trainingSummary: null, onboardingTrainingCompletions: new Set() });
		const trainingOnly = {
			...viewer,
			auth: { capabilityMap: { ...viewer.auth.capabilityMap, criticalTasks: 'none' } }
		};
		const type = (id: string, archivedAt: string | null) => ({ id, archivedAt });
		const types = [type('cpr', null), type('sharp', '2030-01-02T03:04:05Z')];

		await fetchDashboardSummary(
			trainingOnly as unknown as Parameters<typeof fetchDashboardSummary>[0],
			Promise.resolve({ personnel: [], trainingTypes: types, activeOnboardings: [] } as unknown as DashboardBootstrap),
			'2026-10-14',
			'UTC'
		);
		await refreshDashboardSummary(
			{
				...trainingOnly,
				roster: { list: async () => [] },
				trainingCatalog: { listTypes: async () => types },
				onboardingWorkflow: { listActivePacketPersonnelIds: async () => [] }
			} as unknown as Parameters<typeof refreshDashboardSummary>[0],
			'2026-10-14',
			'UTC'
		);

		expect(training.mock.calls.map(([, input]) => input.trainingTypes.map((t: { id: string }) => t.id))).toEqual([
			['cpr'],
			['cpr']
		]);
	});
});
