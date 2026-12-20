import { capabilityMeets, type CapabilityMap, type DurableFeatureLane } from '$lib/access/memberAccessShape';
import type { FeatureKey } from '$lib/access/featureSwitches';
import { POLICY_ACTION_CATALOG } from '$lib/access/policyEvaluator';
import { SETTINGS_PAGES, SETUP_STEPS } from '$features/organization/contracts';

export type OrgNavIcon =
	| 'dashboard'
	| 'calendar'
	| 'personnel'
	| 'rating-scheme'
	| 'training'
	| 'critical-tasks'
	| 'onboarding';

export interface OrgNavItem {
	id: string;
	href: string;
	label: string;
	badgeLabel?: string;
	icon: OrgNavIcon;
	visible: boolean;
	exactMatch: boolean;
	/** Gets its own tab on phones. Every other lane is listed in More. */
	primary: boolean;
	children?: OrgNavSubItem[];
}

export interface OrgNavSubItem {
	id: string;
	href: string;
	label: string;
	routes: string[];
	visible: boolean;
}

export interface OrgBreadcrumb {
	label: string;
	href?: string;
}

const ORG_ROUTE_CHILD_BREADCRUMBS: Record<string, Record<string, string>> = {
	calendar: {
		rosters: 'DA 6',
		bulk: 'Bulk Status',
		reports: 'Reports',
		settings: 'Settings'
	},
	onboarding: {
		history: 'History',
		templates: 'Templates'
	},
	training: {
		reports: 'Reports',
		types: 'Types'
	},
	'critical-tasks': {
		import: 'Import',
		library: 'Library',
		reports: 'Reports'
	},
	personnel: {
		import: 'Import'
	}
};

const SUPPORT_ROUTE_BREADCRUMBS: Record<string, { label: string; children: Record<string, string>; personal?: true }> =
	{
		settings: {
			label: 'Unit settings',
			children: Object.fromEntries(Object.entries(SETTINGS_PAGES).map(([key, page]) => [key, page.label]))
		},
		account: {
			label: 'Account',
			children: { profile: 'Profile', security: 'Sign-in & security' },
			personal: true
		},
		'whats-new': { label: "What's new", children: {}, personal: true },
		setup: {
			label: 'Unit setup',
			children: { ...Object.fromEntries(SETUP_STEPS.map((step) => [step.slug, step.title])), done: 'Done' }
		}
	};

interface PhoneRoute {
	title: string;
	/** What a child's back link says, where the title is too long or says too little. */
	backLabel?: string;
	/** The route the back link opens. Tab roots and lane roots have none. */
	parent?: string;
	/** The page shows one record, and `title` stands in until the record's own name is known. */
	record?: true;
}

const HOME = '/(dashboard)';
const CALENDAR = '/calendar';
const EVENTS = '/calendar/events';
const TASKINGS = '/calendar/taskings';
const PERSONNEL = '/personnel';
const PERSON: PhoneRoute = { title: 'Person', parent: PERSONNEL, record: true };
const CRITICAL_TASKS = '/critical-tasks/(workspace)';
const LIBRARY = '/critical-tasks/(workspace)/library';
const TRAINING = '/training/(workspace)';
const ONBOARDING = '/onboarding';
const SETTINGS = '/settings/overview';

/**
 * The phone header's title and back link for every page under `/org/[orgId]`, keyed by the rest of its route ID.
 * A new page fails the route test until it is listed here.
 */
export const ORG_PHONE_ROUTES: Partial<Record<string, PhoneRoute>> = {
	[HOME]: { title: 'Dashboard' },
	'/account/feedback': { title: 'Feedback', parent: HOME },
	'/account/feedback/[feedbackId]': { title: 'Your feedback', parent: '/account/feedback' },
	'/account/notifications': { title: 'Notifications', parent: HOME },
	'/account/profile': { title: 'Profile', parent: HOME },
	'/account/security': { title: 'Sign-in & security', parent: HOME },
	[CALENDAR]: { title: 'Calendar' },
	'/calendar/assignments': { title: 'Duty planner', parent: CALENDAR },
	'/calendar/bulk': { title: 'Bulk Status', parent: CALENDAR },
	[EVENTS]: { title: 'Events', parent: CALENDAR },
	'/calendar/events/[eventId]': { title: 'Event', parent: EVENTS, record: true },
	'/calendar/import': { title: 'Import statuses', parent: CALENDAR },
	'/calendar/reports': { title: 'Calendar reports', parent: CALENDAR },
	'/calendar/rosters/[typeId]': { title: 'DA 6', parent: CALENDAR, record: true },
	'/calendar/settings': { title: 'Calendar settings', parent: CALENDAR },
	[TASKINGS]: { title: 'Taskings', parent: CALENDAR },
	'/calendar/taskings/[taskingId]': { title: 'Tasking', parent: TASKINGS, record: true },
	[CRITICAL_TASKS]: { title: 'Critical Tasks' },
	'/critical-tasks/(workspace)/[personnelId]': { title: 'Person', parent: CRITICAL_TASKS, record: true },
	'/critical-tasks/(workspace)/import': { title: 'Import completions', parent: CRITICAL_TASKS },
	[LIBRARY]: { title: 'Task library', backLabel: 'Library', parent: CRITICAL_TASKS },
	'/critical-tasks/(workspace)/library/import': { title: 'Import tasks', parent: LIBRARY },
	'/critical-tasks/reports': { title: 'Task reports', parent: CRITICAL_TASKS },
	'/evals': { title: 'Evaluations' },
	[ONBOARDING]: { title: 'Onboarding' },
	'/onboarding/history': { title: 'Onboarding history', parent: ONBOARDING },
	'/onboarding/templates': { title: 'Templates', parent: ONBOARDING },
	[PERSONNEL]: { title: 'Personnel' },
	'/personnel/import': { title: 'Import roster', parent: PERSONNEL },
	'/personnel/[personnelSlug]': PERSON,
	'/personnel/[personnelSlug]/archived': PERSON,
	'/personnel/[personnelSlug]/data-sheet': PERSON,
	'/personnel/[personnelSlug]/files': PERSON,
	'/personnel/[personnelSlug]/log': PERSON,
	'/personnel/[personnelSlug]/readiness': PERSON,
	'/settings': { title: 'Unit settings', parent: HOME },
	[SETTINGS]: { title: 'Unit settings', backLabel: 'Settings', parent: HOME },
	...Object.fromEntries(
		Object.entries(SETTINGS_PAGES)
			.filter(([key]) => key !== 'overview')
			.map(([key, page]) => [`/settings/${key}`, { title: page.label, parent: SETTINGS }])
	),
	'/setup/[step]': { title: 'Unit setup', parent: HOME },
	'/setup/done': { title: 'Unit setup', parent: HOME },
	[TRAINING]: { title: 'Training' },
	'/training/(workspace)/import': { title: 'Import training', parent: TRAINING },
	'/training/(workspace)/types': { title: 'Training types', parent: TRAINING },
	'/training/reports': { title: 'Training reports', parent: TRAINING },
	'/whats-new': { title: "What's new", parent: HOME }
};

const ORG_ROUTE_ROOT = '/org/[orgId]';

export interface OrgPhonePage {
	title: string;
	back: { href: string; label: string } | null;
	record: boolean;
}

export function getOrgPhonePage(routeId: string | null, orgSegment: string, setupStep?: string): OrgPhonePage {
	const orgPath = `/org/${orgSegment}`;
	const key = routeId?.startsWith(ORG_ROUTE_ROOT) ? routeId.slice(ORG_ROUTE_ROOT.length) : '';
	const route = ORG_PHONE_ROUTES[key];
	if (!route) return { title: '', back: { href: orgPath, label: 'Dashboard' }, record: false };

	const step = key === '/setup/[step]' ? SETUP_STEPS.find(({ slug }) => slug === setupStep) : undefined;
	const parent = route.parent ? ORG_PHONE_ROUTES[route.parent] : undefined;
	return {
		title: step?.title ?? route.title,
		back:
			route.parent && parent
				? {
						href: `${orgPath}${route.parent.replace(/\/\([^)]*\)/g, '')}`,
						label: parent.backLabel ?? parent.title
					}
				: null,
		record: route.record === true
	};
}

export function getOrgNavigation(
	orgId: string,
	access: CapabilityMap,
	disabledFeatures: readonly FeatureKey[]
): OrgNavItem[] {
	const canView = (lane: DurableFeatureLane) => {
		return access[lane] !== 'none';
	};
	const calendarPath = `/org/${orgId}/calendar`;

	return [
		{
			id: 'dashboard',
			href: `/org/${orgId}`,
			label: 'Dashboard',
			icon: 'dashboard',
			visible: true,
			exactMatch: true,
			primary: true
		},
		{
			id: 'calendar',
			href: calendarPath,
			label: 'Calendar',
			icon: 'calendar',
			visible: canView('calendar'),
			exactMatch: false,
			primary: true,
			children: [
				{
					id: 'events-taskings',
					href: `${calendarPath}/taskings`,
					label: 'Events & Taskings',
					routes: [`${calendarPath}/events`, `${calendarPath}/taskings`],
					visible: canView('calendar') && !disabledFeatures.includes('eventsAndTaskings')
				},
				{
					id: 'duty-planner',
					href: `${calendarPath}/assignments`,
					label: 'Duty planner',
					routes: [`${calendarPath}/assignments`],
					visible: capabilityMeets(access.calendar, POLICY_ACTION_CATALOG.calendar.manageAssignments.requiredCapability)
				}
			]
		},
		{
			id: 'personnel',
			href: `/org/${orgId}/personnel`,
			label: 'Personnel',
			icon: 'personnel',
			visible: canView('personnel'),
			exactMatch: false,
			primary: true
		},
		{
			id: 'rating-scheme',
			href: `/org/${orgId}/evals`,
			label: 'Evaluations',
			icon: 'rating-scheme',
			visible: canView('ratingScheme'),
			exactMatch: false,
			primary: false
		},
		{
			id: 'training',
			href: `/org/${orgId}/training`,
			label: 'Training',
			icon: 'training',
			visible: canView('training'),
			exactMatch: false,
			primary: true
		},
		{
			id: 'critical-tasks',
			href: `/org/${orgId}/critical-tasks`,
			label: 'Critical Tasks',
			icon: 'critical-tasks',
			visible: canView('criticalTasks'),
			exactMatch: false,
			primary: false
		},
		{
			id: 'onboarding',
			href: `/org/${orgId}/onboarding`,
			label: 'Onboarding',
			icon: 'onboarding',
			visible: canView('onboarding'),
			exactMatch: false,
			primary: false
		}
	];
}

export function isOrgNavItemActive(pathname: string, item: Pick<OrgNavItem, 'href' | 'exactMatch'>): boolean {
	const itemPath = item.href.split('?')[0];

	if (item.exactMatch) {
		return pathname === itemPath;
	}

	return pathname === itemPath || pathname.startsWith(`${itemPath}/`);
}

export function isOrgNavSubItemActive(pathname: string, item: Pick<OrgNavSubItem, 'routes'>): boolean {
	return item.routes.some((route) => pathname === route || pathname.startsWith(`${route}/`));
}

export function getOrgBreadcrumbs(
	pathname: string,
	orgName: string,
	navItems: OrgNavItem[],
	routeLeafLabel?: string | null
): OrgBreadcrumb[] {
	const dashboardItem = navItems.find((item) => item.id === 'dashboard') ?? navItems[0];
	const orgCrumb: OrgBreadcrumb = { label: orgName, href: dashboardItem?.href };
	const supportBreadcrumbs = getSupportRouteBreadcrumbs(pathname, orgCrumb);

	if (supportBreadcrumbs) {
		return supportBreadcrumbs;
	}

	const activeItem = navItems.find((item) => isOrgNavItemActive(pathname, item)) ?? navItems[0];
	const activeLabel = activeItem?.label ?? 'Dashboard';
	const breadcrumbs: OrgBreadcrumb[] = [orgCrumb, { label: activeLabel }];

	if (!activeItem) return breadcrumbs;

	const itemPath = activeItem.href.split('?')[0];
	if (activeItem.id === 'dashboard' && pathname === itemPath && routeLeafLabel) {
		breadcrumbs[1].href = activeItem.href;
		breadcrumbs.push({ label: routeLeafLabel });
		return breadcrumbs;
	}

	if (pathname === itemPath || !pathname.startsWith(`${itemPath}/`)) {
		return breadcrumbs;
	}

	breadcrumbs[1].href = activeItem.href;
	const activeChild = activeItem.children?.find((child) => isOrgNavSubItemActive(pathname, child));
	if (activeChild) {
		breadcrumbs.push({ label: activeChild.label });
		return breadcrumbs;
	}

	const childSegment = pathname.slice(itemPath.length + 1).split('/')[0];
	const childLabel =
		ORG_ROUTE_CHILD_BREADCRUMBS[activeItem.id]?.[childSegment] ??
		(childSegment && personRecordCrumb(activeItem.id, routeLeafLabel));
	if (childLabel) {
		breadcrumbs.push({ label: childLabel });
	}

	return breadcrumbs;
}

function personRecordCrumb(itemId: string, routeLeafLabel: string | null | undefined): string | undefined {
	return itemId === 'personnel' || itemId === 'critical-tasks' ? (routeLeafLabel ?? 'Person') : undefined;
}

function getSupportRouteBreadcrumbs(pathname: string, orgCrumb: OrgBreadcrumb): OrgBreadcrumb[] | null {
	const orgBasePath = orgCrumb.href;

	if (!orgBasePath || !pathname.startsWith(`${orgBasePath}/`)) {
		return null;
	}

	const segments = pathname
		.slice(orgBasePath.length + 1)
		.split('/')
		.filter(Boolean);
	const [primarySegment, childSegment] = segments;

	const route = SUPPORT_ROUTE_BREADCRUMBS[primarySegment];
	if (!route) {
		return null;
	}

	const lead = route.personal ? [] : [orgCrumb];
	const childLabel = childSegment && route.children[childSegment];
	if (!childLabel) {
		return [...lead, { label: route.label }];
	}

	return [
		...lead,
		{
			label: route.label,
			href: `${orgBasePath}/${primarySegment === 'settings' ? 'settings/overview' : primarySegment}`
		},
		{ label: childLabel }
	];
}

export function orgSwitchHref(pathname: string, fromSegment: string, toSegment: string): string {
	const fromPrefix = `/org/${fromSegment}`;
	const inOrg = pathname === fromPrefix || pathname.startsWith(`${fromPrefix}/`);
	const [section, page] = inOrg ? pathname.slice(fromPrefix.length).split('/').filter(Boolean) : [];
	const kept = section === 'settings' && page ? `settings/${page}` : section;
	return kept ? `/org/${toSegment}/${kept}` : `/org/${toSegment}`;
}
