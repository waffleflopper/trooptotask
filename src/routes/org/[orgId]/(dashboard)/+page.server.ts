import { formatDashboardDisplayDate, type DashboardViewerDay } from '$features/dashboard/contracts';
import {
	fetchDashboardAdminAttention,
	fetchDashboardSummary,
	fetchDashboardTaskings,
	withDashboardTiming
} from '$features/dashboard/index.server';
import { createSupabaseOrgSettingsMemberManagementPort, leaveOrganization } from '$features/organization/index.server';
import { POLICY_ACTION_CATALOG } from '$lib/access/policyEvaluator';
import { loadWithContextCore, rethrowOrWrap } from '$lib/server/adapters/httpAdapter';
import { keepStreamedRejectionObserved } from '$lib/server/adapters/streamedWorkspace';
import { buildLayoutRequest, buildRouteRequest } from '$lib/server/adapters/admission.server';
import {
	createRequestAdminAttentionContext,
	createRequestDashboardSummaryContext,
	createRequestDashboardTaskingContext
} from '$lib/server/adapters/dashboardRequestContexts.server';
import { createRequestNotificationContext } from '$lib/server/adapters/notificationRequestContexts.server';
import { viewerTimeZone, viewerToday } from '$lib/server/adapters/viewerDay.server';
import { VIEWER_DAY_DEPENDENCY } from '$lib/utils/viewerTimeZone';
import { redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoadEvent } from './$types';
import { streamDashboardWorkspaceBootstrap } from './dashboardWorkspace.server';
import { streamOrganizationSetupEntry, streamSetupInvitationProgress } from '../setupEntryLoad.server';

export const load = async ({ params, locals, cookies, depends }: PageServerLoadEvent) => {
	depends('app:org-core');
	depends('app:dashboard-data', VIEWER_DAY_DEPENDENCY);
	const { orgId } = params;
	const asOf = viewerToday(cookies);
	const timeZone = viewerTimeZone(cookies);
	const ctx = await buildLayoutRequest(locals, orgId);
	const { dashboard } = await streamDashboardWorkspaceBootstrap({ locals, cookies, request: ctx });
	const { data: summary } = loadWithContextCore(
		ctx,
		{
			policyAction: POLICY_ACTION_CATALOG.identity.viewDashboard,
			defer: true,
			fn: async (ctx) =>
				withDashboardTiming(orgId, 'summary', () =>
					fetchDashboardSummary(
						ctx,
						keepStreamedRejectionObserved(dashboard.data.then((workspace) => workspace.data)),
						asOf,
						timeZone
					)
				)
		},
		() => createRequestDashboardSummaryContext(ctx)
	);
	const { data: taskings } = loadWithContextCore(
		ctx,
		{
			policyAction: POLICY_ACTION_CATALOG.identity.viewDashboard,
			defer: true,
			fn: (ctx) => withDashboardTiming(orgId, 'taskings', () => fetchDashboardTaskings(ctx, asOf))
		},
		() => createRequestDashboardTaskingContext(ctx)
	);

	const adminAttention =
		ctx.auth.role === 'owner' || ctx.auth.role === 'admin'
			? loadWithContextCore(
					ctx,
					{
						policyAction: POLICY_ACTION_CATALOG.identity.viewDashboard,
						defer: true,
						fn: (ctx) => withDashboardTiming(orgId, 'adminAttention', () => fetchDashboardAdminAttention(ctx))
					},
					() => createRequestAdminAttentionContext(ctx)
				).data
			: null;

	const organizationSetup =
		ctx.auth.role === 'owner' ? streamOrganizationSetupEntry({ locals, cookies, orgId: ctx.auth.orgId }) : null;

	return {
		summary,
		taskings,
		adminAttention,
		organizationSetup,
		setupInvitationProgress: organizationSetup
			? streamSetupInvitationProgress({
					request: ctx,
					entry: organizationSetup,
					workspace: dashboard.data,
					summary
				})
			: null,
		breadcrumbLabel: formatDashboardDisplayDate(asOf),
		viewerDay: { date: asOf, timeZone } satisfies DashboardViewerDay
	};
};

export const actions: Actions = {
	leaveOrganization: async (event) => {
		const user = event.locals.user;
		if (!user) throw redirect(303, '/auth/login');

		const formData = await event.request.formData();
		try {
			const ctx = await createRequestNotificationContext(await buildRouteRequest(event));
			await leaveOrganization(
				{
					auth: ctx.auth,
					audit: ctx.audit,
					notifications: ctx.notifications,

					settings: createSupabaseOrgSettingsMemberManagementPort(event.locals)
				},
				{
					membershipId: (formData.get('membershipId') as string) ?? '',
					confirmation: (formData.get('confirmLeaveOrganization') as string) ?? '',
					actorEmail: user.email
				}
			);
		} catch (error) {
			rethrowOrWrap(error);
		}

		throw redirect(303, '/dashboard?show=all');
	}
};
