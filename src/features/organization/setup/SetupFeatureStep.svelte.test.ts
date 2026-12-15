// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { createClientAccess } from '$lib/access/clientAccess';
import { createCapabilityMap } from '$lib/access/memberAccessShape';
import type { FeatureKey } from '$lib/access/featureSwitches';
import type { SetupFacts, SetupStepKey } from './registry';
import type { OrganizationSetup } from './state';
import type { SetupStepSupport, SetupTrainingType } from './featureStepSupport';
import SetupFlowHarness from './test-support/SetupFlowHarness.svelte';
import { trainingTypeEditorStub } from './test-support/trainingTypeEditorStub';

const invalidate = vi.hoisted(() => vi.fn(async (_dependency: string) => {}));
vi.mock('$app/navigation', () => ({ invalidate, goto: vi.fn() }));

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	invalidate.mockClear();
});

const ready = (value: number) => ({ status: 'ready', value }) as const;
const facts: SetupFacts = {
	branch: 'army',
	groups: ready(3),
	activeRanks: ready(28),
	activePeople: ready(4),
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
	lossWarningWindowDays: ready(90)
};
const state: OrganizationSetup = { branch: 'army', answers: {}, finishedAt: null, prompts: {} };

const armyList = [
	{ id: 'sharp', name: 'SHARP', expirationMonths: 12 },
	{ id: 'eo', name: 'Equal Opportunity', expirationMonths: 12 },
	{ id: 'ace', name: 'Suicide Prevention (ACE)', expirationMonths: 12 },
	{ id: 'opsec', name: 'OPSEC', expirationMonths: 12 }
];

function respond(status: number, body: unknown) {
	return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

type Route = (body: Record<string, unknown> | null) => Response;

function stubFetch(routes: Record<string, Route>) {
	const posts: { path: string; body: Record<string, unknown> | null }[] = [];
	vi.stubGlobal(
		'fetch',
		vi.fn(async (url: string, init?: RequestInit) => {
			const path = url.replace('/org/alpha', '');
			const body = init?.body ? JSON.parse(String(init.body)) : null;
			if (init?.method === 'POST') posts.push({ path, body });
			const route = routes[`${init?.method ?? 'GET'} ${path}`];
			if (!route) throw new Error(`Unexpected request ${init?.method ?? 'GET'} ${path}`);
			return route(body);
		})
	);
	return posts;
}

const owner = createClientAccess({ membershipRole: 'owner' });

function open(
	stepKey: SetupStepKey,
	{
		disabledFeatures = [],
		catalog = [],
		support
	}: {
		disabledFeatures?: FeatureKey[];
		catalog?: SetupTrainingType[];
		support?: Partial<SetupStepSupport>;
	} = {}
) {
	const navigate = vi.fn(async (_href: string) => {});
	const source = {
		orgUrlSegment: 'alpha',
		disabledFeatures,
		setupState: state,
		setupFacts: Promise.resolve(facts),
		stepKey,
		isOwner: true,
		navigating: false
	};
	const fullSupport: SetupStepSupport = {
		access: owner,
		trainingSuggestions: (branch) => (branch === 'army' ? armyList : []),
		trainingTypes: { load: async () => catalog, editor: trainingTypeEditorStub },
		...support
	};
	const { rerender } = render(SetupFlowHarness, { props: { source, support: fullSupport, navigate } });
	const reload = (next: { disabledFeatures: FeatureKey[]; support: Partial<SetupStepSupport> }) =>
		rerender({
			source: { ...source, disabledFeatures: next.disabledFeatures },
			support: { ...fullSupport, ...next.support }
		});
	return { navigate, reload };
}

const continueButton = () => screen.getByRole('button', { name: /continue/i });

it('turns a feature off through the Settings switch, then opens the next step', async () => {
	const posts = stubFetch({ 'POST /api/organization/settings': () => respond(200, { success: true }) });
	const { navigate } = open('evaluations');

	await fireEvent.click(screen.getByRole('radio', { name: /We won’t use it/ }));
	await fireEvent.click(screen.getByRole('button', { name: /turn off evaluations/i }));

	await waitFor(() => expect(navigate).toHaveBeenCalledWith('/org/alpha/setup/onboarding'));
	expect(posts).toEqual([
		{ path: '/api/organization/settings', body: { featureSwitch: { feature: 'evaluations', on: false } } }
	]);
	expect(invalidate.mock.calls.map(([dependency]) => dependency).sort()).toEqual([
		'app:org-core',
		'app:organization-setup'
	]);
});

it('opens an off feature on We won’t use it and turns it back on in place', async () => {
	const posts = stubFetch({ 'POST /api/organization/settings': () => respond(200, { success: true }) });
	open('criticalTasks', { disabledFeatures: ['criticalTasks'] });

	expect(screen.getByRole('radio', { name: /We won’t use it/ })).toBeChecked();
	await fireEvent.click(screen.getByRole('button', { name: /back on/i }));

	await waitFor(() =>
		expect(posts).toEqual([
			{ path: '/api/organization/settings', body: { featureSwitch: { feature: 'criticalTasks', on: true } } }
		])
	);
});

it('records Later without touching the switch', async () => {
	const posts = stubFetch({
		'POST /api/organization/setup/answer': () => respond(200, { ...state, answers: { criticalTasks: 'later' } })
	});
	const { navigate } = open('criticalTasks');

	await fireEvent.click(screen.getByRole('radio', { name: /Later/ }));
	await fireEvent.click(continueButton());

	await waitFor(() => expect(navigate).toHaveBeenCalledWith('/org/alpha/setup/evaluations'));
	expect(posts).toEqual([{ path: '/api/organization/setup/answer', body: { step: 'criticalTasks', answer: 'later' } }]);
});

it('adds only the picked suggestions the unit does not have yet', async () => {
	const posts = stubFetch({
		'POST /api/training-types/suggestions': () =>
			respond(200, { failed: [], trainingTypes: [{ name: 'SHARP' }, { name: 'Equal Opportunity' }] })
	});
	const { navigate } = open('training', {
		catalog: [{ id: 'sharp-type', name: 'SHARP', expirationMonths: 12, archivedAt: null }]
	});

	await waitFor(() => expect(screen.getByRole('checkbox', { name: /SHARP/ })).toBeDisabled());
	await fireEvent.click(screen.getByRole('checkbox', { name: /Suicide Prevention/ }));
	await fireEvent.click(screen.getByRole('checkbox', { name: /OPSEC/ }));
	await fireEvent.click(continueButton());

	await waitFor(() => expect(navigate).toHaveBeenCalledWith('/org/alpha/setup/critical-tasks'));
	expect(posts).toEqual([{ path: '/api/training-types/suggestions', body: { branch: 'army', suggestionIds: ['eo'] } }]);
});

it('opens the training type editor on the type the user picks', async () => {
	stubFetch({});
	open('training', { catalog: [{ id: 'pt-type', name: 'Unit PT', expirationMonths: 6, archivedAt: null }] });

	await fireEvent.click(await screen.findByRole('button', { name: /Unit PT/ }));

	expect(screen.getByRole('dialog', { name: 'Training type editor' })).toHaveAttribute('data-type-id', 'pt-type');
});

it('reloads training types after some suggestions fail so the step shows what was saved', async () => {
	const saved = { id: 'eo-type', name: 'Equal Opportunity', expirationMonths: 12, archivedAt: null };
	stubFetch({
		'POST /api/training-types/suggestions': () =>
			respond(200, {
				failed: [{ name: 'OPSEC', message: 'This training type could not be created. Try again.' }],
				trainingTypes: [saved]
			})
	});
	const loads: Promise<SetupTrainingType[]>[] = [];
	const load = vi.fn(() => {
		loads.push(Promise.resolve(loads.length ? [saved] : []));
		return loads[loads.length - 1];
	});
	const { navigate } = open('training', { support: { trainingTypes: { load, editor: trainingTypeEditorStub } } });

	await loads[0];
	await tick();
	await fireEvent.click(continueButton());

	expect(await screen.findByText(/OPSEC could not be added/)).toBeInTheDocument();
	expect(load).toHaveBeenCalledTimes(2);
	await loads[1];
	await tick();
	expect(screen.getByRole('checkbox', { name: /Equal Opportunity/ })).toBeDisabled();
	expect(navigate).not.toHaveBeenCalled();
});

it('shows a viewer without Training configure the step but no picks', async () => {
	const posts = stubFetch({
		'POST /api/organization/setup/answer': () => respond(200, { ...state, answers: { training: 'reviewed' } })
	});
	const { navigate } = open('training', {
		support: {
			access: createClientAccess({
				membershipRole: 'admin',
				capabilityMap: { ...createCapabilityMap('configure'), training: 'view' }
			})
		}
	});

	expect(screen.queryByRole('checkbox')).toBeNull();
	await fireEvent.click(continueButton());

	await waitFor(() => expect(navigate).toHaveBeenCalledWith('/org/alpha/setup/critical-tasks'));
	expect(posts).toEqual([{ path: '/api/organization/setup/answer', body: { step: 'training', answer: 'reviewed' } }]);
});

it('checks every suggestion that arrives after Training is turned back on', async () => {
	const posts = stubFetch({
		'POST /api/organization/settings': () => respond(200, { success: true }),
		'POST /api/training-types/suggestions': () => respond(200, { failed: [], trainingTypes: [] })
	});
	const trainingOff = createClientAccess({
		membershipRole: 'owner',
		capabilityMap: { ...createCapabilityMap('configure'), training: 'none' }
	});
	const { navigate, reload } = open('training', { disabledFeatures: ['training'], support: { access: trainingOff } });

	await fireEvent.click(screen.getByRole('button', { name: /back on/i }));
	await waitFor(() => expect(invalidate).toHaveBeenCalledWith('app:org-core'));
	await reload({ disabledFeatures: [], support: { access: owner } });
	await waitFor(() => expect(continueButton()).toBeEnabled());
	await fireEvent.click(continueButton());

	await waitFor(() => expect(navigate).toHaveBeenCalledWith('/org/alpha/setup/critical-tasks'));
	expect(posts).toEqual([
		{ path: '/api/organization/settings', body: { featureSwitch: { feature: 'training', on: true } } },
		{
			path: '/api/training-types/suggestions',
			body: { branch: 'army', suggestionIds: ['sharp', 'eo', 'ace', 'opsec'] }
		}
	]);
});
