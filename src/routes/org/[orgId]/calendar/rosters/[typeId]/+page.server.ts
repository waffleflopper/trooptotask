import { DA6_DEPENDENCY, loadDa6Setup, loadDa6View, parseMonth } from '$features/calendar/index.server';
import { POLICY_ACTION_CATALOG } from '$lib/access/policyEvaluator';
import { loadWithContext } from '$lib/server/adapters/httpAdapter';
import { createRequestRosterSettingsContext } from '$lib/server/adapters/calendarRequestContexts.server';
import { settleWorkspaceDenial } from '$lib/server/adapters/streamedWorkspace';
import { viewerToday } from '$lib/server/adapters/viewerDay.server';
import { VIEWER_DAY_DEPENDENCY } from '$lib/utils/viewerTimeZone';
import type { PageServerLoad } from './$types';

/** The phone header's name for this page. A refused or failed load leaves "DA 6". */
const rosterName = (data: Promise<{ roster: { name: string } } | { access: 'restricted' }>) =>
	data.then(
		(loaded) => ('roster' in loaded ? loaded.roster.name : null),
		() => null
	);

export const load: PageServerLoad = async ({ params, url, locals, cookies, depends }) => {
	depends('app:org-core', 'app:calendar-data', VIEWER_DAY_DEPENDENCY, DA6_DEPENDENCY);
	const today = viewerToday(cookies);
	const month = parseMonth(url.searchParams.get('month'), today);
	const config = {
		context: createRequestRosterSettingsContext,
		policyAction: POLICY_ACTION_CATALOG.calendar.viewAvailability,
		policyResource: { kind: 'unscoped' },
		defer: true
	} as const;
	if (url.searchParams.get('setup') === '1') {
		const { data } = await loadWithContext(locals, cookies, params.orgId, {
			...config,
			fn: (ctx) => loadDa6Setup(ctx, { typeId: params.typeId, today })
		});
		const setup = settleWorkspaceDenial(data, 'da6');
		return { month, setup: { data: setup }, da6: null, breadcrumbLabel: rosterName(setup) };
	}
	const { data } = await loadWithContext(locals, cookies, params.orgId, {
		...config,
		fn: (ctx) => loadDa6View(ctx, { typeId: params.typeId, month, today })
	});
	const view = settleWorkspaceDenial(data, 'da6');
	return { month, setup: null, da6: { data: view }, breadcrumbLabel: rosterName(view) };
};
