import { createClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import { buildLayoutRequest } from '$lib/server/adapters/requestContexts.server';
import { load as dashboardLayout } from './(dashboard)/+layout.server';
import { load as dashboardPage } from './(dashboard)/+page.server';
import { load as calendar } from './calendar/+layout.server';
import { load as criticalTasks } from './critical-tasks/+layout.server';
import { load as criticalTasksReports } from './critical-tasks/reports/+page.server';
import { load as criticalTasksWorkspace } from './critical-tasks/(workspace)/+layout.server';
import { load as evals } from './evals/+layout.server';
import { load as onboarding } from './onboarding/+layout.server';
import { load as personnel } from './personnel/+layout.server';
import { load as settingsLayout } from './settings/+layout.server';
import { load as settingsPage } from './settings/+page.server';
import { loadYourUnitStep } from './setup/yourUnitLoad.server';
import { load as generalSettings } from './settings/general/+page.server';
import { load as logs } from './settings/logs/+page.server';
import { load as training } from './training/+layout.server';
import { load as trainingReports } from './training/reports/+page.server';
import { load as trainingWorkspace } from './training/(workspace)/+layout.server';

vi.mock('$lib/server/adapters/requestContexts.server', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/server/adapters/requestContexts.server')>();
	return { ...actual, buildLayoutRequest: vi.fn(actual.buildLayoutRequest) };
});

const ORG = '11111111-1111-4111-8111-111111111111';
const lanes = [
	{ name: 'Dashboard layout', load: dashboardLayout },
	{ name: 'Dashboard page', load: dashboardPage },
	{ name: 'Calendar', load: calendar },
	{ name: 'Critical Tasks reports', load: criticalTasksReports },
	{ name: 'Critical Tasks workspace', load: criticalTasksWorkspace },
	{ name: 'Evals', load: evals },
	{ name: 'Onboarding', load: onboarding },
	{ name: 'Personnel', load: personnel },
	{ name: 'Settings layout', load: settingsLayout },
	{ name: 'Settings index', load: settingsPage },
	{ name: 'Settings section', load: generalSettings },
	{ name: 'Settings logs', load: logs },
	{ name: 'Training reports', load: trainingReports },
	{ name: 'Training workspace', load: trainingWorkspace }
];
// These check only the Organization and its switch; each load beneath them checks membership.
const featureLayouts = [
	{ name: 'Critical Tasks', load: criticalTasks },
	{ name: 'Training', load: training }
];

function eventFor<TEvent>(
	state: 'unknown' | 'suspended' | 'nonmember' | 'member' | 'viewer' = 'member',
	disabledFeatures: string[] = []
) {
	const supabase = createClient('http://lane-load.invalid', 'synthetic-request-key', {
		auth: { persistSession: false, autoRefreshToken: false },
		global: {
			fetch: async (input) => {
				const url = new URL(String(input));
				if (url.pathname.endsWith('/organizations'))
					return Response.json(
						state === 'unknown'
							? null
							: {
									id: ORG,
									name: 'Alpha',
									url_slug: 'alpha',
									suspended_at: state === 'suspended' ? '2026-01-01T00:00:00Z' : null,
									disabled_features: disabledFeatures
								}
					);
				if (url.pathname.endsWith('/rpc/read_request_member_access'))
					return Response.json(
						state === 'nonmember'
							? null
							: {
									id: 'membership-1',
									role: 'member',
									member_preset: 'viewer',
									capability_overrides: Object.fromEntries(
										['calendar', 'personnel', 'training', 'criticalTasks', 'onboarding', 'ratingScheme'].map((lane) => [
											lane,
											state === 'viewer' ? 'view' : 'none'
										])
									),
									access_scope_kind: 'organization',
									access_scope_group_ids: []
								}
					);
				// A viewer's private reads stay pending, so the load must return without them.
				if (state === 'viewer') return new Promise<Response>(() => {});
				throw new Error(`Private data must not be loaded: ${url.pathname}`);
			}
		}
	});
	return {
		locals: { supabase, actor: { userId: 'user-1' }, session: null },
		params: { orgId: 'alpha' },
		cookies: { get: () => undefined, getAll: () => [] },
		url: new URL('http://lane-load.invalid/org/alpha'),
		depends: () => undefined,
		route: { id: '/org/[orgId]/settings/general' },
		untrack: <T>(read: () => T) => read(),
		parent: () => {
			throw new Error('Feature loads must not rerun ancestors');
		}
	} as unknown as TEvent;
}

describe.each([...lanes, ...featureLayouts])('$name Organization admission', ({ name, load }) => {
	it('rejects an unknown Organization without running ancestors or private reads', async () => {
		await expect(load(eventFor('unknown'))).rejects.toMatchObject({
			status: 404,
			body: { message: 'Organization not found' }
		});
	});
	it('preserves the suspended Organization response', async () => {
		const result = load(eventFor('suspended'));
		if (name.startsWith('Settings')) {
			await expect(result).rejects.toMatchObject({ status: 303, location: '/org/alpha' });
		} else {
			await expect(result).rejects.toMatchObject({ status: 403, body: { message: 'Organization is suspended' } });
		}
	});
});

it.each(lanes)('$name rejects a non-member without running ancestors or private reads', async ({ load }) => {
	await expect(load(eventFor('nonmember'))).rejects.toMatchObject({ status: 403 });
});

it.each([
	{ name: 'Dashboard', loads: [dashboardLayout] },
	{ name: 'Dashboard page', loads: [dashboardPage] },
	{ name: 'Calendar', loads: [calendar] },
	{ name: 'Critical Tasks', loads: [criticalTasks, criticalTasksWorkspace] },
	{ name: 'Evals', loads: [evals] },
	{ name: 'Onboarding', loads: [onboarding] },
	{ name: 'Personnel', loads: [personnel] },
	{ name: 'Training', loads: [training, trainingWorkspace] },
	{ name: 'Setup People step', loads: [(event: never) => loadYourUnitStep('personnel', event)] },
	{ name: 'Setup Calendar step', loads: [(event: never) => loadYourUnitStep('calendar', event)] }
])('$name builds one admitted request per lane load', async ({ loads }) => {
	const event = eventFor<never>('viewer');
	vi.mocked(buildLayoutRequest).mockClear();

	for (const load of loads) await load(event);

	expect(buildLayoutRequest).toHaveBeenCalledTimes(1);
});

it.each([
	{ load: training, feature: 'training' },
	{ load: trainingWorkspace, feature: 'training' },
	{ load: criticalTasks, feature: 'criticalTasks' },
	{ load: criticalTasksWorkspace, feature: 'criticalTasks' },
	{ load: evals, feature: 'evaluations' },
	{ load: onboarding, feature: 'onboarding' }
])('keeps a disabled $feature lane closed', async ({ load, feature }) => {
	await expect(load(eventFor('member', [feature]))).rejects.toMatchObject({
		status: 403,
		body: { featureOff: feature }
	});
});

it('streams Calendar denial without fetching private facts or running ancestors', async () => {
	const result = await calendar(eventFor());
	await expect(result && result.calendar.data).resolves.toEqual({ laneKey: 'calendar', access: 'restricted' });
});

it('streams Training denial without fetching private facts or running ancestors', async () => {
	const result = await trainingWorkspace(eventFor());
	await expect(result && result.training.data).resolves.toEqual({ laneKey: 'training', access: 'restricted' });
});

it('streams Critical Tasks denial without fetching private facts or running ancestors', async () => {
	const result = await criticalTasksWorkspace(eventFor());
	await expect(result && result.criticalTasks.data).resolves.toEqual({
		laneKey: 'critical-tasks',
		access: 'restricted'
	});
});

it('streams Evals denial without fetching private facts or running ancestors', async () => {
	const result = await evals(eventFor());
	await expect(result && result.ratingScheme.data).resolves.toEqual({ laneKey: 'ratingScheme', access: 'restricted' });
});
