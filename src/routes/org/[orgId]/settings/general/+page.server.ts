import { redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { buildRouteRequest } from '$lib/server/adapters/requestContexts.server';
import {
	createSupabaseOrganizationProfilePort,
	clearOrganizationUrlSlug,
	renameOrganization,
	updateOrganizationUrlSlug
} from '$features/organization/index.server';
import { toActionFailure } from '$lib/server/adapters/httpAdapter';
import { loadSettingsPage } from '$lib/server/adapters/settings/settingsLoad.server';
import { loadGeneralSettings } from '$lib/server/adapters/settings/settingsGeneral.server';
import { createSettingsUnitSummaryContext } from '$lib/server/adapters/settings/settingsRequestContexts.server';

export const load: PageServerLoad = (event) =>
	loadSettingsPage(event, createSettingsUnitSummaryContext, (ctx, { organization }) => ({
		generalSettings: loadGeneralSettings(ctx, organization)
	}));

export const actions: Actions = {
	updateName: async (event) => {
		const { request, locals } = event;
		const user = locals.user;
		if (!user) throw redirect(303, '/auth/login');

		const formData = await request.formData();
		const nameRaw = formData.get('name');
		try {
			const ctx = await buildRouteRequest(event);
			return await renameOrganization(
				{
					auth: ctx.auth,
					audit: ctx.audit,

					administration: createSupabaseOrganizationProfilePort(locals)
				},
				{
					name: typeof nameRaw === 'string' ? nameRaw : ''
				}
			);
		} catch (error) {
			return toActionFailure('error', error);
		}
	},

	updateSlug: async (event) => {
		const { request, locals } = event;
		const user = locals.user;
		if (!user) throw redirect(303, '/auth/login');

		const formData = await request.formData();
		const urlSlugRaw = formData.get('urlSlug');
		let orgUrlSlug: string;
		try {
			const ctx = await buildRouteRequest(event);
			const result = await updateOrganizationUrlSlug(
				{
					auth: ctx.auth,
					audit: ctx.audit,

					administration: createSupabaseOrganizationProfilePort(locals)
				},
				{
					urlSlug: typeof urlSlugRaw === 'string' ? urlSlugRaw : ''
				}
			);
			orgUrlSlug = result.orgUrlSlug;
		} catch (error) {
			return toActionFailure('slugError', error);
		}

		throw redirect(303, `/org/${orgUrlSlug}/settings/general`);
	},

	clearSlug: async (event) => {
		const { locals } = event;
		const user = locals.user;
		if (!user) throw redirect(303, '/auth/login');

		let orgId: string;
		try {
			const ctx = await buildRouteRequest(event);
			await clearOrganizationUrlSlug({
				auth: ctx.auth,
				audit: ctx.audit,

				administration: createSupabaseOrganizationProfilePort(locals)
			});
			orgId = ctx.auth.orgId;
		} catch (error) {
			return toActionFailure('slugError', error);
		}

		throw redirect(303, `/org/${orgId}/settings/general`);
	}
};
