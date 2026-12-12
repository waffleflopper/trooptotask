import { redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { parseMemberAccessEditFormData } from '$lib/access/memberAccessCommands';
import { toActionFailure } from '$lib/server/adapters/httpAdapter';
import { keepStreamedRejectionObserved } from '$lib/server/adapters/streamedWorkspace';
import { buildRouteRequest } from '$lib/server/adapters/admission.server';
import { createAccountSetupLinkIssuancePorts } from '$lib/server/adapters/identityRequestContexts.server';
import { createRequestNotificationContext } from '$lib/server/adapters/notificationRequestContexts.server';
import { createOrganizationInvitationPorts } from '$lib/server/adapters/organizationRequestContexts.server';
import { listScopeGroups } from '$features/personnel/index.server';
import { BUILT_IN_ARMY_RANK_OPTIONS } from '$features/personnel/contracts';
import {
	createSupabaseOrgSettingsMemberManagementPort,
	loadMembersSettings,
	inviteOrganizationMembers,
	removeOrganizationMember,
	resendOrganizationInvitation,
	revokeOrganizationInvitation,
	setOrganizationMemberName,
	updateOrganizationMemberAccess
} from '$features/organization/index.server';
import { loadSettingsPage } from '$lib/server/adapters/settings/settingsLoad.server';
import {
	createSettingsMembersContext,
	createSettingsSensitiveNotificationContext
} from '$lib/server/adapters/settings/settingsRequestContexts.server';

export const load: PageServerLoad = (event) =>
	loadSettingsPage(event, createSettingsMembersContext, async (ctx, { common }) => {
		const membersSettings = await loadMembersSettings(ctx, {
			isAdmin: common.isAdmin,
			groups: listScopeGroups(ctx),
			closedInvitations: keepStreamedRejectionObserved(
				ctx.organizationSettings.listInvitations(ctx.auth.orgId, 'closed')
			)
		});
		void keepStreamedRejectionObserved(membersSettings.sections.members.invitationHistory);
		return { membersSettings, ranks: BUILT_IN_ARMY_RANK_OPTIONS };
	});

export const actions: Actions = {
	invite: async (event) => {
		const { request, locals } = event;
		const user = locals.user;
		if (!user) throw redirect(303, '/auth/login');

		const formData = await request.formData();
		try {
			const ctx = createSettingsSensitiveNotificationContext(await buildRouteRequest(event));
			const origin = event.url?.origin ?? new URL(request.url).origin;
			const accessCommand = parseMemberAccessEditFormData(formData);
			return await inviteOrganizationMembers(
				{
					auth: ctx.auth,
					audit: ctx.audit,
					notifications: ctx.notifications,

					settings: createSupabaseOrgSettingsMemberManagementPort(locals),
					...createOrganizationInvitationPorts(),
					sensitiveActionAuthorizer: ctx.sensitiveActionAuthorizer,
					...createAccountSetupLinkIssuancePorts()
				},
				{
					emails: String(formData.get('emails') ?? ''),
					membershipRole: accessCommand.membershipRole,
					memberAccess: accessCommand.memberAccess,
					actorEmail: user.email,
					origin
				}
			);
		} catch (error) {
			return toActionFailure('inviteError', error);
		}
	},

	resendInvite: async (event) => {
		const { request, locals } = event;
		const user = locals.user;
		if (!user) throw redirect(303, '/auth/login');

		const formData = await request.formData();
		try {
			const ctx = createRequestNotificationContext(await buildRouteRequest(event));
			const origin = event.url?.origin ?? new URL(request.url).origin;
			return await resendOrganizationInvitation(
				{
					auth: ctx.auth,
					audit: ctx.audit,
					notifications: ctx.notifications,

					settings: createSupabaseOrgSettingsMemberManagementPort(locals),
					...createOrganizationInvitationPorts()
				},
				{
					inviteId: (formData.get('inviteId') as string) ?? '',
					actorEmail: user.email,
					origin
				}
			);
		} catch (error) {
			return toActionFailure('inviteError', error);
		}
	},

	revokeInvite: async (event) => {
		const { request, locals } = event;
		const user = locals.user;
		if (!user) throw redirect(303, '/auth/login');

		const formData = await request.formData();
		try {
			const ctx = createRequestNotificationContext(await buildRouteRequest(event));
			return await revokeOrganizationInvitation(
				{
					auth: ctx.auth,
					audit: ctx.audit,
					notifications: ctx.notifications,

					settings: createSupabaseOrgSettingsMemberManagementPort(locals)
				},
				{ inviteId: (formData.get('inviteId') as string) ?? '' }
			);
		} catch (error) {
			return toActionFailure('inviteError', error);
		}
	},

	removeMember: async (event) => {
		const { request, locals } = event;
		const user = locals.user;
		if (!user) throw redirect(303, '/auth/login');

		const formData = await request.formData();
		try {
			const ctx = createSettingsSensitiveNotificationContext(await buildRouteRequest(event));
			return await removeOrganizationMember(
				{
					auth: ctx.auth,
					audit: ctx.audit,
					notifications: ctx.notifications,

					settings: createSupabaseOrgSettingsMemberManagementPort(locals),
					sensitiveActionAuthorizer: ctx.sensitiveActionAuthorizer
				},
				{
					membershipId: (formData.get('membershipId') as string) ?? '',
					actorEmail: user.email
				}
			);
		} catch (error) {
			return toActionFailure('memberError', error);
		}
	},

	updateMemberAccess: async (event) => {
		const { request, locals } = event;
		const user = locals.user;
		if (!user) throw redirect(303, '/auth/login');

		const formData = await request.formData();
		try {
			const routeRequest = await buildRouteRequest(event);
			const ctx = createSettingsSensitiveNotificationContext(routeRequest);
			const accessCommand = parseMemberAccessEditFormData(formData);
			return await updateOrganizationMemberAccess(
				{
					auth: ctx.auth,
					audit: ctx.audit,
					notifications: ctx.notifications,

					settings: createSupabaseOrgSettingsMemberManagementPort(locals),
					sensitiveActionAuthorizer: ctx.sensitiveActionAuthorizer,
					disabledFeatures: routeRequest.disabledFeatures
				},
				{
					membershipId: (formData.get('membershipId') as string) ?? '',
					membershipRole: accessCommand.membershipRole,
					memberAccess: accessCommand.memberAccess,
					actorEmail: user.email
				}
			);
		} catch (error) {
			return toActionFailure('accessError', error);
		}
	},

	setMemberName: async (event) => {
		const { request, locals } = event;
		if (!locals.user) throw redirect(303, '/auth/login');

		const formData = await request.formData();
		try {
			const ctx = createRequestNotificationContext(await buildRouteRequest(event));
			return await setOrganizationMemberName(
				{
					auth: ctx.auth,
					audit: ctx.audit,
					notifications: ctx.notifications,

					settings: createSupabaseOrgSettingsMemberManagementPort(locals)
				},
				{
					membershipId: (formData.get('membershipId') as string) ?? '',
					rank: formData.get('rank'),
					firstName: formData.get('firstName'),
					lastName: formData.get('lastName'),
					allowedRanks: BUILT_IN_ARMY_RANK_OPTIONS
				}
			);
		} catch (error) {
			return toActionFailure('nameError', error);
		}
	}
};
