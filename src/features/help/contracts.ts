import type { FeatureKey } from '$lib/access/featureSwitches';
import {
	ACCESS_LANE_LABELS,
	CAPABILITY_LEVEL_LABELS,
	capabilityMeets,
	type AdvisoryGroupScope,
	type CapabilityLevel,
	type CapabilityMap,
	type DurableFeatureLane,
	type MembershipRole
} from '$lib/access/memberAccessShape';

export type HelpArea =
	| 'dashboard'
	| 'calendar'
	| 'personnel'
	| 'training'
	| 'criticalTasks'
	| 'onboarding'
	| 'evaluations'
	| 'settings';

export const HELP_AREA_LABELS: Record<HelpArea, string> = {
	dashboard: 'Dashboard',
	calendar: 'Calendar',
	personnel: 'Personnel',
	training: 'Training',
	criticalTasks: 'Critical tasks',
	onboarding: 'Onboarding',
	evaluations: 'Evaluations',
	settings: 'Unit settings'
};

export type HelpRouteKey = string;

export type HelpAccess =
	| { lane: DurableFeatureLane; level: Exclude<CapabilityLevel, 'none'>; wholeUnit?: true }
	| { role: Exclude<MembershipRole, 'member'> };

export interface HelpStep {
	text: string;
	to?: string;
	access?: HelpAccess;
	feature?: FeatureKey;
}

export interface HelpGuide {
	/** Kebab-case and stable: it is the `?help=` value people share. */
	id: string;
	title: string;
	summary: string;
	area: HelpArea;
	routes: readonly HelpRouteKey[];
	keywords: readonly string[];
	feature?: FeatureKey;
	access?: HelpAccess;
	missed?: true;
	lead: string;
	steps: readonly HelpStep[];
	note?: string;
	next?: string;
}

export interface HelpViewer {
	role: MembershipRole;
	capabilityMap: CapabilityMap;
	scopeKind: AdvisoryGroupScope['kind'];
	disabledFeatures: readonly FeatureKey[];
}

export function helpRouteKey(routeId: string | null): HelpRouteKey | null {
	const prefix = '/org/[orgId]';
	if (!routeId || (routeId !== prefix && !routeId.startsWith(`${prefix}/`))) return null;
	return routeId
		.slice(prefix.length)
		.split('/')
		.filter((segment) => segment && !/^\(.+\)$/.test(segment))
		.join('/');
}

export function helpPagePath(orgUrlSegment: string, pathname: string): HelpRouteKey | null {
	const prefix = `/org/${orgUrlSegment}`;
	if (pathname !== prefix && !pathname.startsWith(`${prefix}/`)) return null;
	return pathname.slice(prefix.length).split('/').filter(Boolean).join('/');
}

function routeDepth(guideRoute: HelpRouteKey, current: HelpRouteKey): number {
	if (guideRoute === current) return Number.MAX_SAFE_INTEGER;
	if (guideRoute && current.startsWith(`${guideRoute}/`)) return guideRoute.split('/').length;
	return -1;
}

export function guidesForRoute(
	guides: readonly HelpGuide[],
	current: HelpRouteKey,
	path?: HelpRouteKey | null
): HelpGuide[] {
	const pages = path && path !== current ? [current, path] : [current];
	return guides
		.map((guide, order) => ({
			guide,
			order,
			depth: Math.max(...guide.routes.flatMap((route) => pages.map((page) => routeDepth(route, page))))
		}))
		.filter((entry) => entry.depth >= 0)
		.sort((a, b) => b.depth - a.depth || a.order - b.order)
		.map((entry) => entry.guide);
}

export function searchGuides(guides: readonly HelpGuide[], query: string): HelpGuide[] {
	const words = query.toLowerCase().split(/\s+/).filter(Boolean);
	if (!words.length) return [];
	return guides
		.map((guide, order) => {
			const title = guide.title.toLowerCase();
			const haystack = [title, guide.summary, HELP_AREA_LABELS[guide.area], ...guide.keywords].join(' ').toLowerCase();
			if (!words.every((word) => haystack.includes(word))) return null;
			return { guide, order, titleHits: words.filter((word) => title.includes(word)).length };
		})
		.filter((entry) => entry !== null)
		.sort((a, b) => b.titleHits - a.titleHits || a.order - b.order)
		.map((entry) => entry.guide);
}

export function isGuideAvailable(guide: HelpGuide, viewer: HelpViewer): boolean {
	return !guide.feature || !viewer.disabledFeatures.includes(guide.feature);
}

export function isStepAvailable(step: HelpStep, viewer: HelpViewer): boolean {
	return !step.feature || !viewer.disabledFeatures.includes(step.feature);
}

export function canMeetAccess(access: HelpAccess | undefined, viewer: HelpViewer): boolean {
	if (!access) return true;
	if ('role' in access) return viewer.role === 'owner' || viewer.role === access.role;
	if (!capabilityMeets(viewer.capabilityMap[access.lane], access.level)) return false;
	return !access.wholeUnit || viewer.scopeKind === 'organization';
}

export function canFollowGuide(guide: HelpGuide, viewer: HelpViewer): boolean {
	return canMeetAccess(guide.access, viewer);
}

export function accessGap(access: HelpAccess | undefined, viewer: HelpViewer): string | undefined {
	if (!access || canMeetAccess(access, viewer)) return undefined;
	if ('role' in access) {
		return access.role === 'owner' ? 'Only owners can do this.' : 'Only owners and admins can do this.';
	}
	if (!capabilityMeets(viewer.capabilityMap[access.lane], access.level)) {
		const need = `${ACCESS_LANE_LABELS[access.lane]} ${CAPABILITY_LEVEL_LABELS[access.level]} access`;
		return `You need ${need}${access.wholeUnit ? ' across the whole unit' : ''}.`;
	}
	return 'This works across the whole unit, and your access covers only your Groups.';
}

export const HELP_PARAM = 'help';

export type HelpView = { guide: string | null };

export type HelpPageUrl = Pick<URL, 'origin' | 'pathname' | 'search' | 'hash'> & {
	searchParams: Pick<URLSearchParams, 'get'>;
};

export function readHelpView(state: { help?: HelpView | null }, url: HelpPageUrl): HelpView | null {
	if (state.help !== undefined) return state.help;
	const param = url.searchParams.get(HELP_PARAM);
	return param === null ? null : { guide: param || null };
}

export function helpLocation(url: HelpPageUrl, guide: string | null | undefined): string {
	const params = new URLSearchParams(url.search);
	if (guide === undefined) params.delete(HELP_PARAM);
	else params.set(HELP_PARAM, guide ?? '');
	const query = params.toString();
	return `${url.pathname}${query ? `?${query}` : ''}${url.hash}`;
}

export function splitStepTarget(to: string): { key: HelpRouteKey; query: string } {
	const [key, ...rest] = to.split('?');
	return { key, query: rest.join('?') };
}

export const SETUP_EMBEDS: Readonly<Record<HelpRouteKey, HelpRouteKey>> = {
	'setup/groups': 'personnel',
	'setup/personnel': 'personnel/import',
	'setup/calendar': 'calendar/settings',
	'setup/training': 'training/types',
	'setup/invite': 'settings/members'
};

const STEP_QUERY_DEFAULTS: Readonly<Record<HelpRouteKey, Readonly<Record<string, string>>>> = {
	'calendar/settings': { section: 'status' },
	'calendar/bulk': { tab: 'add' }
};

export interface HelpPage {
	routeKey: HelpRouteKey | null;
	path: HelpRouteKey | null;
	params: Pick<URLSearchParams, 'get'>;
}

export function isStepHere(to: string, page: HelpPage): boolean {
	const { key, query } = splitStepTarget(to);
	if (page.path !== null && SETUP_EMBEDS[page.path] === key) return true;
	if (key !== page.routeKey && key !== page.path) return false;
	return [...new URLSearchParams(query)].every(
		([name, value]) => (page.params.get(name) ?? STEP_QUERY_DEFAULTS[key]?.[name]) === value
	);
}

export function stepHref(orgUrlSegment: string, to: string, guideId: string): string | null {
	const { key, query } = splitStepTarget(to);
	if (key.includes('[')) return null;
	const params = new URLSearchParams(query);
	params.set(HELP_PARAM, guideId);
	return `/org/${orgUrlSegment}${key ? `/${key}` : ''}?${params}`;
}
