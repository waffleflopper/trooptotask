// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { flushSync } from 'svelte';
import type { SetupFacts, SetupStepKey } from './registry';
import type { OrganizationSetup } from './state';
import { SetupFlow, type SetupFlowSource } from './setupFlow.svelte';

const { invalidate } = vi.hoisted(() => ({ invalidate: vi.fn(async (_dependency: string) => {}) }));
vi.mock('$app/navigation', () => ({ invalidate }));

const ready = (value: number) => ({ status: 'ready', value }) as const;

function facts(overrides: Partial<SetupFacts> = {}): SetupFacts {
	return {
		branch: null,
		groups: ready(0),
		activeRanks: ready(0),
		activePeople: ready(0),
		statusTypes: ready(0),
		assignmentTypes: ready(0),
		trainingTypes: ready(0),
		criticalTasks: ready(0),
		evaluations: ready(0),
		onboardingTemplates: ready(0),
		events: ready(0),
		taskings: ready(0),
		members: ready(1),
		pendingInvitations: ready(0),
		lossWarningWindowDays: ready(90),
		...overrides
	};
}

const empty: OrganizationSetup = { branch: null, answers: {}, finishedAt: null, prompts: {} };

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((done) => (resolve = done));
	return { promise, resolve };
}

function respond(status: number, body: unknown) {
	return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function setup(stepKey: SetupStepKey | null, unitFacts = facts()) {
	const source = $state<SetupFlowSource>({
		orgUrlSegment: 'alpha',
		isOwner: true,
		disabledFeatures: [],
		setupState: empty,
		setupFacts: Promise.resolve(unitFacts),
		stepKey,
		navigating: false
	});
	const navigate = vi.fn(async (_href: string) => {});
	let flow!: SetupFlow;
	const destroy = $effect.root(() => {
		flow = new SetupFlow(() => ({ ...source }), navigate);
	});
	cleanups.push(destroy);
	return { flow, navigate, source };
}

const cleanups: (() => void)[] = [];
afterEach(() => {
	cleanups.splice(0).forEach((destroy) => destroy());
	vi.unstubAllGlobals();
	invalidate.mockClear();
});

async function settle() {
	await new Promise((done) => setTimeout(done, 0));
	flushSync();
}

describe('Continue', () => {
	it('records the step reviewed, then opens the next step', async () => {
		const fetch = vi.fn(async () => respond(200, { ...empty, answers: { groups: 'reviewed' } }));
		vi.stubGlobal('fetch', fetch);
		const { flow, navigate } = setup('groups');
		await settle();

		await flow.continue();

		expect(fetch).toHaveBeenCalledWith(
			'/org/alpha/api/organization/setup/answer',
			expect.objectContaining({ body: JSON.stringify({ step: 'groups', answer: 'reviewed' }) })
		);
		expect(navigate).toHaveBeenCalledWith('/org/alpha/setup/ranks');
		expect(flow.rail.find((step) => step.key === 'groups')?.state).toBe('done');
	});

	it('writes nothing when the unit data already makes the step Done', async () => {
		const fetch = vi.fn();
		vi.stubGlobal('fetch', fetch);
		const { flow, navigate } = setup('personnel', facts({ activePeople: ready(3) }));
		await settle();

		await flow.continue();

		expect(fetch).not.toHaveBeenCalled();
		expect(navigate).toHaveBeenCalledWith('/org/alpha/setup/calendar');
	});
});

describe('Finish', () => {
	it('records the finish, then lands on the Dashboard', async () => {
		const finishedAt = '2026-10-26T12:00:00.000Z';
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => respond(200, { ...empty, finishedAt }))
		);
		const { flow, navigate } = setup(null);
		await settle();

		await flow.finish();

		expect(flow.state.finishedAt).toBe(finishedAt);
		expect(navigate).toHaveBeenCalledWith('/org/alpha', { invalidate: ['app:organization-setup'] });
	});
});

describe('Facts', () => {
	it('marks only the steps whose fact source failed and keeps the rest derived', async () => {
		const { flow } = setup('welcome', facts({ trainingTypes: { status: 'error', message: 'timeout' } }));
		expect(flow.rail.every((step) => step.state === null)).toBe(true);
		await settle();

		const withErrors = flow.rail.filter((step) => step.loadErrors.length > 0).map((step) => step.key);
		expect(withErrors).toEqual(['training']);
		expect(flow.rail.find((step) => step.key === 'invite')?.state).toBe('notAnswered');
	});
});

describe('Finish later', () => {
	it.each([
		['declined', { ...empty, prompts: { setup: { never: true as const } } }],
		['finished', { ...empty, finishedAt: '2026-10-26T12:00:00.000Z' }]
	])('leaves %s setup without changing prompt state', async (_, state) => {
		const writes: unknown[] = [];
		vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
			writes.push(init.body);
			return respond(200, { ...empty, prompts: { setup: { snoozedUntil: '2026-10-28' } } });
		});
		const { flow, source, navigate } = setup('ranks');
		source.setupState = state;
		await settle();

		await flow.finishLater();

		expect(writes).toEqual([]);
		expect(navigate).toHaveBeenCalledWith('/org/alpha', { invalidate: ['app:organization-setup'] });
		expect(flow.state).toEqual(state);
	});

	it('awaits the owner snooze before applying state and opening the Dashboard', async () => {
		const response = deferred<Response>();
		const writes: unknown[] = [];
		vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
			writes.push({ url, body: JSON.parse(String(init.body)) });
			return response.promise;
		});
		const { flow, navigate, source } = setup('ranks');
		source.setupState = { ...empty, branch: 'army', answers: { groups: 'reviewed' } };
		await settle();

		const leaving = flow.finishLater();
		await flow.finishLater();
		expect(flow.pending).toBe(true);
		expect(navigate).not.toHaveBeenCalled();
		expect(writes).toEqual([
			{ url: '/org/alpha/api/organization/setup/prompt', body: { key: 'setup', choice: 'tomorrow' } }
		]);
		response.resolve(respond(200, { ...source.setupState, prompts: { setup: { snoozedUntil: '2026-10-28' } } }));
		await leaving;

		expect(flow.state).toEqual({
			branch: 'army',
			answers: { groups: 'reviewed' },
			finishedAt: null,
			prompts: { setup: { snoozedUntil: '2026-10-28' } }
		});
		expect(navigate).toHaveBeenCalledWith('/org/alpha', { invalidate: ['app:organization-setup'] });
		expect(flow.pending).toBe(false);
	});

	it('takes an admin to the Dashboard without changing prompt state', async () => {
		const writes: unknown[] = [];
		vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
			writes.push(init.body);
			return respond(200, empty);
		});
		const { flow, source, navigate } = setup('ranks');
		source.isOwner = false;
		await settle();

		await flow.finishLater();

		expect(navigate).toHaveBeenCalledWith('/org/alpha', { invalidate: ['app:organization-setup'] });
		expect(flow.state).toEqual({ branch: null, answers: {}, finishedAt: null, prompts: {} });
		expect(writes).toEqual([]);
	});

	it.each([200, 503])('ignores a late %s snooze after switching units', async (status) => {
		const response = deferred<Response>();
		vi.stubGlobal('fetch', () => response.promise);
		const { flow, source, navigate } = setup('ranks');
		await settle();

		const leaving = flow.finishLater();
		flow.leave('/org/alpha/setup/ranks', '/org/bravo/setup/ranks');
		source.orgUrlSegment = 'bravo';
		response.resolve(
			respond(
				status,
				status === 200
					? { ...empty, prompts: { setup: { snoozedUntil: '2026-10-28' } } }
					: { message: 'Storage unavailable' }
			)
		);
		await leaving;

		expect(flow.dashboardHref).toBe('/org/bravo');
		expect(flow.state).toEqual({ branch: null, answers: {}, finishedAt: null, prompts: {} });
		expect(flow.error).toBeNull();
		expect(flow.pending).toBe(false);
		expect(navigate).not.toHaveBeenCalled();
	});
});

describe('saveBranch', () => {
	it('applies the saved branch to the open step', async () => {
		const fetch = vi.fn(async () => respond(200, { ...empty, branch: 'army' }));
		vi.stubGlobal('fetch', fetch);
		const { flow } = setup('welcome');
		await settle();

		expect(await flow.saveBranch('army')).toBe(true);

		expect(fetch).toHaveBeenCalledWith(
			'/org/alpha/api/organization/setup/branch',
			expect.objectContaining({ body: JSON.stringify({ branch: 'army' }) })
		);
		expect(flow.state.branch).toBe('army');
		expect(flow.rail.find((step) => step.key === 'welcome')?.state).toBe('done');
	});
});

describe('Writes that change the unit', () => {
	it.each([false, true])('posts Calendar picks and ignores a response after leaving: %s', async (left) => {
		const response = deferred<Response>();
		const requests: { url: string; body: unknown }[] = [];
		vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
			requests.push({ url, body: JSON.parse(String(init.body)) });
			return response.promise;
		});
		const { flow } = setup('calendar');
		await settle();
		const adding = flow.addCalendarSuggestions({ statusIds: ['leave'], assignmentIds: ['staff-duty'] });
		if (left) flow.leave();
		response.resolve(
			respond(200, { failed: [], statusTypes: [{ id: 'leave-saved' }], assignmentTypes: [{ id: 'duty-saved' }] })
		);
		expect(await adding).toEqual(
			left ? null : { failed: [], statusTypes: [{ id: 'leave-saved' }], assignmentTypes: [{ id: 'duty-saved' }] }
		);
		expect(requests).toEqual([
			{ url: '/org/alpha/api/calendar-suggestions', body: { statusIds: ['leave'], assignmentIds: ['staff-duty'] } }
		]);
		expect(invalidate).toHaveBeenCalledWith('app:organization-setup');
	});
});
