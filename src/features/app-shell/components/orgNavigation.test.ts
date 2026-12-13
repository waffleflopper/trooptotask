import { describe, expect, it } from 'vitest';
import { orgSwitchHref } from './orgNavigation';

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
