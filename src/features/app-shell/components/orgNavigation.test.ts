import { globSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getOrgNavigation, getOrgPhonePage, ORG_PHONE_ROUTES, orgSwitchHref } from './orgNavigation';
import type { CapabilityMap } from '$lib/access/memberAccessShape';

const PERSON = ['Person', 'Personnel', '/org/unit/personnel'] as const;
const PERSONNEL_LIST = ['Personnel', null, null] as const;
const home = (title: string) => [title, 'Dashboard', '/org/unit'] as const;
const calendar = (title: string) => [title, 'Calendar', '/org/unit/calendar'] as const;
const criticalTasks = (title: string) => [title, 'Critical Tasks', '/org/unit/critical-tasks'] as const;
const onboarding = (title: string) => [title, 'Onboarding', '/org/unit/onboarding'] as const;
const settings = (title: string) => [title, 'Settings', '/org/unit/settings/overview'] as const;
const training = (title: string) => [title, 'Training', '/org/unit/training'] as const;

/** Route directory under `src/routes/org/[orgId]`, then the phone header's title, back label and back href. */
const EXPECTED: Record<string, readonly [string, string | null, string | null]> = {
	'(dashboard)': ['Dashboard', null, null],
	'account/feedback': home('Feedback'),
	'account/feedback/[feedbackId]': ['Your feedback', 'Feedback', '/org/unit/account/feedback'],
	'account/notifications': home('Notifications'),
	'account/profile': home('Profile'),
	'account/security': home('Sign-in & security'),
	calendar: ['Calendar', null, null],
	'calendar/assignments': calendar('Duty planner'),
	'calendar/bulk': calendar('Bulk Status'),
	'calendar/events': calendar('Events'),
	'calendar/events/[eventId]': ['Event', 'Events', '/org/unit/calendar/events'],
	'calendar/import': calendar('Import statuses'),
	'calendar/reports': calendar('Calendar reports'),
	'calendar/rosters/[typeId]': calendar('DA 6'),
	'calendar/settings': calendar('Calendar settings'),
	'calendar/taskings': calendar('Taskings'),
	'calendar/taskings/[taskingId]': ['Tasking', 'Taskings', '/org/unit/calendar/taskings'],
	'critical-tasks/(workspace)': ['Critical Tasks', null, null],
	'critical-tasks/(workspace)/[personnelId]': criticalTasks('Person'),
	'critical-tasks/(workspace)/import': criticalTasks('Import completions'),
	'critical-tasks/(workspace)/library': criticalTasks('Task library'),
	'critical-tasks/(workspace)/library/import': ['Import tasks', 'Library', '/org/unit/critical-tasks/library'],
	'critical-tasks/reports': criticalTasks('Task reports'),
	evals: ['Evaluations', null, null],
	onboarding: ['Onboarding', null, null],
	'onboarding/history': onboarding('Onboarding history'),
	'onboarding/templates': onboarding('Templates'),
	personnel: PERSONNEL_LIST,
	'personnel/[personnelSlug]': PERSON,
	'personnel/[personnelSlug]/archived': PERSON,
	'personnel/[personnelSlug]/data-sheet': PERSON,
	'personnel/[personnelSlug]/files': PERSON,
	'personnel/[personnelSlug]/log': PERSON,
	'personnel/[personnelSlug]/readiness': PERSON,
	'personnel/import': ['Import roster', 'Personnel', '/org/unit/personnel'],
	settings: home('Unit settings'),
	'settings/approvals': settings('Approvals'),
	'settings/archives': settings('Archives'),
	'settings/danger': settings('Danger zone'),
	'settings/exports': settings('Exports'),
	'settings/features': settings('Features'),
	'settings/general': settings('General'),
	'settings/logs': settings('Logs'),
	'settings/members': settings('Members'),
	'settings/overview': home('Unit settings'),
	'settings/policies': settings('Policies'),
	'settings/ranks': settings('Ranks'),
	'setup/[step]': home('Unit setup'),
	'setup/done': home('Unit setup'),
	'training/(workspace)': ['Training', null, null],
	'training/(workspace)/import': training('Import training'),
	'training/(workspace)/types': training('Training types'),
	'training/reports': training('Training reports'),
	'whats-new': home("What's new")
};

const ORG_ROUTES_FOLDER = join(import.meta.dirname, '../../../routes/org/[orgId]');
const pageRoutes = [...new Set(globSync('**/+page*.svelte', { cwd: ORG_ROUTES_FOLDER }).map((file) => dirname(file)))];

describe('phone header routes', () => {
	it('finds the org pages, including those that reset their layout', () => {
		expect(pageRoutes.length).toBeGreaterThanOrEqual(54);
		expect(pageRoutes).toEqual(expect.arrayContaining(['calendar/events', 'calendar/taskings/[taskingId]']));
	});

	it('lists exactly the org pages', () => {
		const listed = Object.keys(ORG_PHONE_ROUTES).map((key) => key.slice(1));
		expect(listed.sort()).toEqual([...pageRoutes].sort());
		expect(Object.keys(EXPECTED).sort()).toEqual([...pageRoutes].sort());
	});

	it.each(pageRoutes)('%s has its title and back link', (route) => {
		const [title, label, href] = EXPECTED[route];
		const page = getOrgPhonePage(`/org/[orgId]/${route}`, 'unit');
		expect(page.title).toBe(title);
		expect(page.back).toEqual(label ? { label, href } : null);
	});

	it('never sends a back link to its own page or to one that only redirects', () => {
		for (const [key, route] of Object.entries(ORG_PHONE_ROUTES)) {
			if (!route?.parent) continue;
			expect(route.parent).not.toBe(key);
			expect(ORG_PHONE_ROUTES).toHaveProperty([route.parent]);
			// `/settings` redirects to the overview, so it can be no page's parent.
			expect(route.parent).not.toBe('/settings');
		}
	});

	it('names a setup step after the step', () => {
		expect(getOrgPhonePage('/org/[orgId]/setup/[step]', 'unit', 'ranks').title).toBe('Ranks');
	});

	it('marks only pages about one record as waiting for its name', () => {
		const records = pageRoutes.filter((route) => getOrgPhonePage(`/org/[orgId]/${route}`, 'unit').record);
		expect(records.sort()).toEqual(
			[
				'calendar/events/[eventId]',
				'calendar/rosters/[typeId]',
				'calendar/taskings/[taskingId]',
				'critical-tasks/(workspace)/[personnelId]',
				...pageRoutes.filter((route) => route.startsWith('personnel/[personnelSlug]'))
			].sort()
		);
	});

	it.each([null, '/org/[orgId]', '/org/[orgId]/nowhere', '/account'])(
		'gives %s no title and a way home, never a borrowed one',
		(routeId) => {
			expect(getOrgPhonePage(routeId, 'unit')).toEqual({
				title: '',
				back: { label: 'Dashboard', href: '/org/unit' },
				record: false
			});
		}
	);
});

describe('phone tabs', () => {
	const scoped: CapabilityMap = {
		personnel: 'none',
		calendar: 'view',
		training: 'none',
		criticalTasks: 'view',
		onboarding: 'none',
		ratingScheme: 'none'
	};

	it('offers a scoped member only the lanes they can view', () => {
		const visible = getOrgNavigation('unit', scoped, []).filter((item) => item.visible);
		expect(visible.filter((item) => item.primary).map((item) => item.label)).toEqual(['Dashboard', 'Calendar']);
		expect(visible.filter((item) => !item.primary).map((item) => item.label)).toEqual(['Critical Tasks']);
	});
});

describe('orgSwitchHref', () => {
	it.each([
		['a record page keeps only its section', '/org/unit-a/personnel/verify-able', '/org/unit-b/personnel'],
		['a record sub-page keeps only its section', '/org/unit-a/personnel/verify-able/log', '/org/unit-b/personnel'],
		['a tasking keeps only Calendar', '/org/unit-a/calendar/taskings/t-1', '/org/unit-b/calendar'],
		['a section root stays on that section', '/org/unit-a/training', '/org/unit-b/training'],
		['a settings page keeps its page', '/org/unit-a/settings/ranks', '/org/unit-b/settings/ranks'],
		['the settings root stays on settings', '/org/unit-a/settings', '/org/unit-b/settings'],
		['the Unit landing page stays on the landing page', '/org/unit-a', '/org/unit-b'],
		['a path outside the Unit lands on the landing page', '/account', '/org/unit-b'],
		['a Unit whose segment prefixes another is not matched', '/org/unit-ab/personnel/x', '/org/unit-b']
	])('%s', (_case, pathname, expected) => {
		expect(orgSwitchHref(pathname, 'unit-a', 'unit-b')).toBe(expected);
	});
});
