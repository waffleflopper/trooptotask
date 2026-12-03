// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import type {
	OnboardingTemplate,
	OnboardingTemplateStep,
	OnboardingWorkspaceResult,
	PersonnelOnboarding
} from '$features/onboarding/contracts';
import type { Personnel } from '$features/personnel/contracts';
import { onboardingWorkspaceLane } from '$features/onboarding';

vi.mock('$features/app-shell', () => ({
	getAppShellContext: () => ({
		orgId: 'org-1',
		orgName: 'Test Unit',
		userId: 'user-1',
		role: 'owner',
		isOwner: true,
		isAdmin: false,
		isPrivileged: true,
		orgUrlSegment: 'org-1',
		scopeSet: { kind: 'organization' },
		capabilityMap: {
			calendar: 'configure',
			personnel: 'configure',
			training: 'configure',
			onboarding: 'configure',
			members: 'configure',
			criticalTasks: 'configure',
			ratingScheme: 'configure',
			reports: 'configure'
		},
		hasCapability: vi.fn(() => true),
		affordanceForFeatureAction: vi.fn(() => ({
			visible: true,
			allowed: true,
			disabled: false,
			explanation: null
		}))
	})
}));

import Page from './+page.svelte';
import OnboardingRoute from './onboardingRoute.test.svelte';

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	Object.values(onboardingWorkspaceLane).forEach((store) => store.unload());
});

function renderRoute(data: Record<string, unknown>) {
	const view = render(OnboardingRoute, { props: { Page, data: data as never } });
	return { rerender: (next: Record<string, unknown>) => view.rerender({ Page, data: next as never }) };
}

function createDeferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});

	return {
		promise,
		resolve,
		reject
	};
}

interface Rows {
	personnel?: Personnel[];
	templates?: OnboardingTemplate[];
	steps?: OnboardingTemplateStep[];
	onboardings?: PersonnelOnboarding[];
}

function makeBootstrap({
	personnel = [],
	templates = [],
	steps = [],
	onboardings = []
}: Rows = {}): OnboardingWorkspaceResult {
	return {
		laneKey: 'onboarding',
		data: {
			onboardingTemplates: templates,
			onboardingTemplateSteps: steps,
			onboardings,
			personnel,
			groups: [],
			trainingTypes: [],
			rankCatalogUnavailable: false,
			rankCatalog: [],
			typicalDaysToFinish: null,
			noteAuthors: {},
			archiveRetentionMonths: null
		},
		hydration: {
			orgId: 'org-1',
			confirmedChangesByTab: {},
			personnel: { snapshotKey: 'personnel:1', items: personnel },
			groups: { snapshotKey: 'groups:1', items: [] },
			trainingTypes: { snapshotKey: 'training-types:1', items: [] },
			onboardingTemplates: { snapshotKey: 'templates:1', items: { templates, steps } },
			onboardings: { snapshotKey: 'onboardings:1', items: onboardings }
		}
	};
}

function makeOnboarding(overrides: Partial<PersonnelOnboarding> = {}): PersonnelOnboarding {
	return {
		id: 'onboarding-1',
		personnelId: 'personnel-1',
		startedAt: '2026-01-01T00:00:00Z',
		completedAt: null,
		cancelledAt: null,
		status: 'in_progress',
		steps: [],
		templateId: 'template-1',
		...overrides
	};
}

describe('onboarding page', () => {
	it('renders a loading shell while onboarding workspace data is still streaming', async () => {
		const deferred = createDeferred<OnboardingWorkspaceResult>();

		renderRoute({ session: null, onboarding: { data: deferred.promise } });

		expect(screen.getByRole('status', { name: 'Loading onboarding' })).toBeTruthy();

		deferred.resolve(makeBootstrap());

		await waitFor(() => {
			expect(screen.queryByRole('status')).toBeNull();
		});
		expect(screen.getByRole('heading', { name: 'Onboarding' })).toBeTruthy();
	});

	it('lists only in-progress onboardings when mixed data is seeded', async () => {
		const personnel: Personnel[] = [
			{
				id: 'p-active',
				rank: 'SGT',
				firstName: 'Riley',
				lastName: 'Active',
				mos: '25U',
				clinicRole: 'Signal',
				groupId: 'group-alpha',
				groupName: 'Alpha'
			},
			{
				id: 'p-completed',
				rank: 'SSG',
				firstName: 'Casey',
				lastName: 'Complete',
				mos: '11B',
				clinicRole: 'Team Leader',
				groupId: 'group-alpha',
				groupName: 'Alpha'
			},
			{
				id: 'p-cancelled',
				rank: 'CPL',
				firstName: 'Drew',
				lastName: 'Cancelled',
				mos: '68W',
				clinicRole: 'Medic',
				groupId: 'group-alpha',
				groupName: 'Alpha'
			}
		];
		const templates: OnboardingTemplate[] = [
			{
				id: 'template-1',
				orgId: 'org-1',
				name: 'Reception',
				description: null,
				createdAt: '2026-01-01',
				isDefault: false
			}
		];
		const steps: OnboardingTemplateStep[] = [
			{
				id: 'template-step-1',
				templateId: 'template-1',
				name: 'Sign in',
				description: null,
				stepType: 'checkbox',
				trainingTypeId: null,
				stages: null,
				sortOrder: 0
			}
		];
		const onboardings = [
			makeOnboarding({ id: 'active-onboarding', personnelId: 'p-active', status: 'in_progress' }),
			makeOnboarding({
				id: 'completed-onboarding',
				personnelId: 'p-completed',
				status: 'completed',
				completedAt: '2026-02-01T00:00:00Z'
			}),
			makeOnboarding({
				id: 'cancelled-onboarding',
				personnelId: 'p-cancelled',
				status: 'cancelled',
				cancelledAt: '2026-02-02T00:00:00Z'
			})
		];

		renderRoute({ session: null, onboarding: { data: makeBootstrap({ personnel, templates, steps, onboardings }) } });

		expect(await screen.findByText('1 Soldier in processing')).toBeTruthy();
		expect(screen.getByText('SGT Active, Riley')).toBeTruthy();
		expect(screen.queryByText('SSG Complete, Casey')).toBeNull();
		expect(screen.queryByText('CPL Cancelled, Drew')).toBeNull();
	});

	it('keeps the page on screen while a refresh of the same Organization streams, and after it rejects', async () => {
		const shell = { org: { id: 'org-1' } };
		const view = renderRoute({ shell, session: null, onboarding: { data: Promise.resolve(makeBootstrap()) } });
		await screen.findByRole('heading', { name: 'Onboarding' });

		const refresh = createDeferred<OnboardingWorkspaceResult>();
		await view.rerender({ shell, session: null, onboarding: { data: refresh.promise } });
		expect(screen.getByRole('heading', { name: 'Onboarding' })).toBeTruthy();
		expect(screen.queryByRole('status', { name: 'Loading onboarding' })).toBeNull();

		vi.spyOn(console, 'error').mockImplementation(() => {});
		refresh.reject(new Error('onboarding failed'));
		await refresh.promise.catch(() => {});
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(screen.getByRole('heading', { name: 'Onboarding' })).toBeTruthy();
	});

	it('drops the page to its loading shell at once when the Organization changes', async () => {
		const view = renderRoute({ shell: { org: { id: 'org-1' } }, session: null, onboarding: { data: makeBootstrap() } });
		await screen.findByRole('heading', { name: 'Onboarding' });

		const next = createDeferred<OnboardingWorkspaceResult>();
		await view.rerender({ shell: { org: { id: 'org-2' } }, session: null, onboarding: { data: next.promise } });
		expect(screen.getByRole('status', { name: 'Loading onboarding' })).toBeTruthy();
		expect(screen.queryByRole('heading', { name: 'Onboarding' })).toBeNull();
	});

	it('shows the Onboarding load error with Retry and never a stuck loading status when the source rejects', async () => {
		const reload = vi.fn();
		vi.stubGlobal('location', { ...window.location, reload });
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const rejected = Promise.reject(new Error('onboarding failed'));
		rejected.catch(() => {});

		renderRoute({ shell: { org: { id: 'org-1' } }, session: null, onboarding: { data: rejected } });

		expect((await screen.findByRole('alert')).textContent).toContain('Unable to load Onboarding');
		expect(screen.queryByRole('status')).toBeNull();
		expect(screen.queryByRole('heading', { name: 'Onboarding' })).toBeNull();
		await fireEvent.click(screen.getByRole('button', { name: 'Retry Onboarding' }));
		expect(reload).toHaveBeenCalledTimes(1);
	});
});
