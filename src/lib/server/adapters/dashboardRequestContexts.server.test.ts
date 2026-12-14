import { groupCoverageForTest } from '$lib/access/test-support/groupCoverage';
import { createClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchCriticalTasksDashboardSummary } from '$features/critical-tasks/index.server';
import { fetchDashboardSummary, refreshDashboardSummary } from '$features/dashboard/index.server';
import type { DashboardBootstrap } from '$features/dashboard/contracts';
import { createTestContext } from './testContext.test-support';
import { createRequestDashboardSummaryContext } from './dashboardRequestContexts.server';

const { getAdminClient } = vi.hoisted(() => ({ getAdminClient: vi.fn() }));
vi.mock('$lib/server/supabase', () => ({ getAdminClient }));

function request(
	groupIds: string[] = ['group-alpha'],
	criticalTasks: 'view' | 'none' = 'view',
	training: 'view' | 'none' = 'none'
) {
	const ctx = createTestContext({
		auth: {
			role: 'member',
			isPrivileged: false,
			scopeSet: groupCoverageForTest({ kind: 'groups', groupIds }),
			capabilityMap: {
				calendar: 'none',
				personnel: 'none',
				training,
				criticalTasks,
				onboarding: 'none',
				ratingScheme: 'none'
			}
		}
	});
	ctx.store.seed('organizations', [{ id: ctx.auth.orgId, critical_tasks_default_expiration_months: 12 }]);
	ctx.store.seed('groups', [
		{ id: 'group-alpha', organization_id: ctx.auth.orgId, name: 'Alpha', parent_id: null, depth: 1 }
	]);
	ctx.store.seed('ict_tasks', [
		{
			id: 'task-common',
			organization_id: ctx.auth.orgId,
			task_code: '081-833-0010',
			title: 'Open airway',
			category: 'Medical',
			mos: [],
			expiration_months: 12,
			sort_order: 0,
			parent_id: null,
			depth: 1,
			archived_at: null,
			created_at: '2026-01-01T00:00:00Z'
		}
	]);
	const completions = [
		{
			id: 'completion-alpha',
			organization_id: ctx.auth.orgId,
			personnel_id: 'person-alpha',
			ict_task_id: 'task-common',
			completed_at: '2026-01-15',
			validation_method: 'Demonstration',
			created_at: '2026-01-15T00:00:00Z'
		}
	];
	const providerFetch = vi.fn(async (input: RequestInfo | URL) => {
		const url = new URL(input instanceof Request ? input.url : input.toString());
		if (url.pathname !== '/rest/v1/personnel') throw new Error('Unexpected admin query');
		expect(url.searchParams.get('organization_id')).toBe(`eq.${ctx.auth.orgId}`);
		expect(url.searchParams.get('group_id')).toBe('in.(group-alpha)');
		expect(url.searchParams.get('archived_at')).toBe('is.null');
		return Response.json([
			{
				id: 'person-alpha',
				organization_id: ctx.auth.orgId,
				group_id: 'group-alpha',
				first_name: 'Ann',
				last_name: 'Alpha',
				rank: 'SGT',
				mos: '68W',
				archived_at: null,
				groups: { name: 'Alpha', parent_id: null, depth: 1 }
			}
		]);
	});
	const options = { auth: { persistSession: false, autoRefreshToken: false } };
	getAdminClient.mockReturnValue(
		createClient('http://127.0.0.1:9', 'synthetic-admin', {
			...options,
			global: { fetch: providerFetch }
		})
	);
	const supabase = createClient('http://127.0.0.1:9', 'synthetic-request', {
		...options,
		global: {
			fetch: async (input) => {
				const url = new URL(input instanceof Request ? input.url : input.toString());
				if (url.pathname === '/rest/v1/organization_rank_catalog') {
					expect(url.searchParams.get('organization_id')).toBe(`eq.${ctx.auth.orgId}`);
					return Response.json([]);
				}
				if (url.pathname === '/rest/v1/organizations') {
					expect(url.searchParams.get('id')).toBe(`eq.${ctx.auth.orgId}`);
					return Response.json({
						critical_tasks_default_expiration_months: 12,
						critical_tasks_expiring_soon_warning_days: 60
					});
				}
				if (url.pathname === '/rest/v1/groups') {
					expect(url.searchParams.get('organization_id')).toBe(`eq.${ctx.auth.orgId}`);
					expect(url.searchParams.has('group_id')).toBe(false);
					return Response.json(await ctx.rawStore.findMany('groups', ctx.auth.orgId));
				}
				if (url.pathname === '/rest/v1/training_types') {
					return Response.json([
						{
							id: 'cpr',
							name: 'CPR',
							expiration_months: null,
							applies_to_roles: [],
							applies_to_mos: [],
							applies_to_ranks: [],
							excluded_roles: [],
							excluded_mos: [],
							excluded_ranks: [],
							archived_at: null
						}
					]);
				}
				if (url.pathname === '/rest/v1/personnel_trainings') {
					expect(url.searchParams.get('personnel_id')).toBe('in.(person-alpha)');
					return Response.json([], { headers: { 'Content-Range': '*/0' } });
				}
				if (url.pathname === '/rest/v1/personnel_ict_completions') {
					expect(url.searchParams.get('organization_id')).toBe(`eq.${ctx.auth.orgId}`);
					expect(url.searchParams.get('personnel_id')).toBe('in.(person-alpha)');
					expect(url.searchParams.get('ict_task_id')).toBe('in.(task-common)');
					return Response.json(completions);
				}
				if (url.pathname !== '/rest/v1/ict_tasks') throw new Error('Ordinary Personnel read is forbidden');
				expect(url.searchParams.get('organization_id')).toBe(`eq.${ctx.auth.orgId}`);
				expect(url.searchParams.get('archived_at')).toBe('is.null');
				return Response.json(await ctx.rawStore.findMany('ict_tasks', ctx.auth.orgId));
			}
		}
	});
	return { ...ctx, supabase, session: null };
}

const workspace = Promise.resolve({
	personnel: [],
	trainingTypes: [],
	activeOnboardings: []
} as unknown as DashboardBootstrap);

describe('Dashboard request composition', () => {
	beforeEach(() => {
		getAdminClient.mockReset();
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-03-20T12:00:00Z'));
	});
	afterEach(() => vi.useRealTimers());

	it('loads readiness through the real selected context for a scoped Critical Tasks-only viewer', async () => {
		const ctx = createRequestDashboardSummaryContext(request());
		await expect(fetchDashboardSummary(ctx, workspace, '2026-03-20', 'UTC')).resolves.toMatchObject({
			trainingSummary: null,
			ictlSummary: { readyCount: 1, applicableCount: 1, overallReadinessPercent: 100 },
			onboardingTrainingCompletions: []
		});
	});

	it('counts scoped Training requirements on load and refresh without Personnel access', async () => {
		const ctx = createRequestDashboardSummaryContext(request(['group-alpha'], 'none', 'view'));
		const trainingTypes = await ctx.trainingCatalog.listTypes();
		const bootstrap = Promise.resolve({ personnel: [], trainingTypes, activeOnboardings: [] });
		const expected = {
			trainingSummary: { missing: 1, byGroup: [{ groupId: 'group-alpha', applicable: 1, current: 0 }] }
		};
		await expect(fetchDashboardSummary(ctx, bootstrap, '2026-03-20', 'UTC')).resolves.toMatchObject(expected);
		await expect(refreshDashboardSummary(ctx, '2026-03-20', 'UTC')).resolves.toMatchObject(expected);
	});

	it('settles an empty Group scope without acquiring the privileged roster client', async () => {
		const ctx = createRequestDashboardSummaryContext(request([]));
		await expect(fetchDashboardSummary(ctx, workspace, '2026-03-20', 'UTC')).resolves.toMatchObject({
			ictlSummary: { readyCount: 0, applicableCount: 0 }
		});
		expect(getAdminClient).not.toHaveBeenCalled();
	});

	it('keeps a disabled Critical Tasks summary unloaded', async () => {
		const ctx = createRequestDashboardSummaryContext(request(['group-alpha'], 'none'));
		ctx.organizationSettings.findCriticalTasksDefaults = async () => {
			throw new Error('Disabled summary read Organization settings');
		};
		await expect(fetchDashboardSummary(ctx, workspace, '2026-03-20', 'UTC')).resolves.toMatchObject({
			trainingSummary: null,
			ictlSummary: null,
			onboardingTrainingCompletions: []
		});
		expect(getAdminClient).not.toHaveBeenCalled();
	});

	it('denies a readiness read without Critical Tasks access before acquiring the privileged roster client', async () => {
		const ctx = createRequestDashboardSummaryContext(request(['group-alpha'], 'none'));
		await expect(
			fetchCriticalTasksDashboardSummary(ctx, { asOf: '2026-03-20', timeZone: 'UTC' })
		).rejects.toMatchObject({ status: 403 });
		expect(getAdminClient).not.toHaveBeenCalled();
	});
});
