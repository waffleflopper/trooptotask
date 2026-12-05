// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import TemplatesRoute from './templatesRoute.test.svelte';
import { createClientAccess } from '$lib/access/clientAccess';
import { createCapabilityMap } from '$lib/access/memberAccessShape';
import type { ScopeSet } from '$lib/access/memberAccessShape';
import {
	onboardingTemplateStore,
	onboardingWorkspaceLane,
	type OnboardingTemplate,
	type OnboardingTemplateStep,
	type PersonnelOnboarding
} from '$features/onboarding';
import type { OnboardingWorkspaceResult } from '$features/onboarding/contracts';
import type { TrainingTypeLabel } from '$features/training/contracts';
import { createReadyAppShellRouteData } from '../../appShell.test-support';
import { openToolbarMore, stubToolbarWidths } from '$lib/test-support/toolbarWidths';

const { gotoMock } = vi.hoisted(() => ({ gotoMock: vi.fn() }));
vi.mock('$app/navigation', async (importOriginal) => ({
	...(await importOriginal<typeof import('$app/navigation')>()),
	goto: gotoMock
}));

vi.mock('$lib/utils/browserStorage', () => ({ getBrowserLocalStorage: () => globalThis.localStorage }));

let canConfigure = true;
let membershipRole: 'member' | 'admin' = 'member';
let scopeSet: ScopeSet = { kind: 'organization' };

vi.mock('$features/app-shell', async (importOriginal) => ({
	...(await importOriginal<Record<string, unknown>>()),
	getAppShellContext: () => ({
		orgId: 'org-1',
		orgUrlSegment: 'org-1',
		userId: 'user-1',
		...createClientAccess({
			membershipRole,
			capabilityMap: { ...createCapabilityMap('none'), onboarding: canConfigure ? 'configure' : 'view' },
			scopeSet
		})
	})
}));

afterEach(() => {
	cleanup();
	localStorage.clear();
	canConfigure = true;
	membershipRole = 'member';
	scopeSet = { kind: 'organization' };
	vi.unstubAllGlobals();
	gotoMock.mockReset();
	Object.values(onboardingWorkspaceLane).forEach((store) => store.unload());
});

function step(id: string, name: string, sortOrder: number, overrides: Partial<OnboardingTemplateStep> = {}) {
	return {
		id,
		templateId: 'template-1',
		name,
		description: null,
		stepType: 'checkbox' as const,
		trainingTypeId: null,
		stages: null,
		sortOrder,
		...overrides
	};
}

function packet(id: string, personnelId: string): PersonnelOnboarding {
	return {
		id,
		personnelId,
		startedAt: '2026-01-05',
		completedAt: null,
		cancelledAt: null,
		status: 'in_progress',
		steps: [],
		templateId: 'template-1'
	};
}

const standardArrival: OnboardingTemplate = {
	id: 'template-1',
	orgId: 'org-1',
	name: 'Standard Arrival',
	description: 'Default packet',
	createdAt: '2026-01-01T00:00:00.000Z',
	isDefault: false
};

interface WorkspaceRows {
	templates?: OnboardingTemplate[];
	templateSteps?: OnboardingTemplateStep[];
	packets?: PersonnelOnboarding[];
	trainingTypes?: TrainingTypeLabel[] | Promise<TrainingTypeLabel[]>;
	key?: string;
}

function workspaceFor({
	templates = [standardArrival],
	templateSteps = [step('step-1', 'Initial counseling', 0)],
	packets = [],
	trainingTypes = [],
	key = '1'
}: WorkspaceRows = {}): OnboardingWorkspaceResult {
	return {
		laneKey: 'onboarding',
		data: {
			onboardingTemplates: templates,
			onboardingTemplateSteps: templateSteps,
			onboardings: packets,
			personnel: [],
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
			personnel: { snapshotKey: 'personnel', items: [] },
			groups: { snapshotKey: 'groups', items: [] },
			trainingTypes: { snapshotKey: `training-types:${key}`, items: trainingTypes },
			onboardingTemplates: { snapshotKey: `templates:${key}`, items: { templates, steps: templateSteps } },
			onboardings: { snapshotKey: `onboardings:${key}`, items: packets }
		}
	} as OnboardingWorkspaceResult;
}

function routeData(
	workspace: OnboardingWorkspaceResult | Promise<OnboardingWorkspaceResult>,
	activePacketCounts: Record<string, number> = {}
) {
	return {
		...createReadyAppShellRouteData({ orgId: 'org-1' }),
		identitySessionScope: null,
		session: null,
		orgId: 'org-1',
		activePacketCounts,
		onboarding: { data: workspace }
	};
}

function renderRoute(data: ReturnType<typeof routeData>) {
	const view = render(TemplatesRoute, { props: { data: data as never } });
	return {
		...view,
		reopen: async () => {
			await view.rerender({ data: data as never, open: false });
			await view.rerender({ data: data as never, open: true });
		}
	};
}

async function renderTemplatesPage({
	activePacketCounts = {},
	...rows
}: WorkspaceRows & { activePacketCounts?: Record<string, number> } = {}) {
	const rendered = renderRoute(routeData(workspaceFor(rows), activePacketCounts));
	await waitFor(() => expect(screen.queryByText('Loading onboarding templates...')).toBeNull());
	return rendered;
}

function requestBody(fetchMock: ReturnType<typeof vi.fn>, call = 0) {
	return JSON.parse(fetchMock.mock.calls[call][1].body as string);
}

describe('onboarding templates page', () => {
	it('shows a viewer the Active onboarding link and no template actions, on the row and in More', async () => {
		canConfigure = false;
		const widths = stubToolbarWidths();
		await renderTemplatesPage();

		expect(screen.getByRole('heading', { name: 'Standard Arrival' })).toBeTruthy();
		for (const name of ['Duplicate', 'Delete', 'Rename Standard Arrival', 'Add step']) {
			expect(screen.queryByRole('button', { name })).toBeNull();
		}

		const toolbarName = 'Onboarding template controls';
		const row = within(screen.getByRole('toolbar', { name: toolbarName }));
		expect(row.getByRole('link', { name: 'Active onboarding' }).getAttribute('href')).toBe('/org/org-1/onboarding');
		expect(row.queryByRole('button', { name: 'New template' })).toBeNull();

		await widths.foldAll();
		const menu = await openToolbarMore(toolbarName);
		expect(within(menu).getByRole('menuitem', { name: 'Active onboarding' })).toBeTruthy();
		expect(within(menu).queryByRole('menuitem', { name: 'New template' })).toBeNull();
	});

	it('lets an Organization admin make a template the default and clear it again', async () => {
		membershipRole = 'admin';
		const fetchMock = vi
			.fn()
			.mockImplementationOnce(async () => Response.json({ templateId: 'template-1' }))
			.mockImplementationOnce(async () => Response.json({ templateId: null }));
		vi.stubGlobal('fetch', fetchMock);
		await renderTemplatesPage();

		expect(screen.queryByText('Default')).toBeNull();
		await fireEvent.click(screen.getByRole('button', { name: 'Make default' }));

		await waitFor(() => expect(screen.getByRole('button', { name: 'Clear default' })).toBeTruthy());
		expect(fetchMock.mock.calls[0][0]).toBe('/org/org-1/api/onboarding-templates/default');
		expect(fetchMock.mock.calls[0][1].method).toBe('PUT');
		expect(requestBody(fetchMock)).toEqual({ templateId: 'template-1' });
		expect(screen.getAllByText('Default').length).toBeGreaterThan(0);
		expect(onboardingTemplateStore.templates.find((item) => item.id === 'template-1')?.isDefault).toBe(true);

		await fireEvent.click(screen.getByRole('button', { name: 'Clear default' }));
		await waitFor(() => expect(screen.getByRole('button', { name: 'Make default' })).toBeTruthy());
		expect(requestBody(fetchMock, 1)).toEqual({ templateId: null });
		expect(onboardingTemplateStore.templates.find((item) => item.id === 'template-1')?.isDefault).toBe(false);
	});

	it('hides the default control from a member who can configure templates but is not an admin', async () => {
		await renderTemplatesPage();

		expect(screen.getByRole('button', { name: 'Duplicate' })).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Make default' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Clear default' })).toBeNull();
	});

	it('hides all definition actions for a Group-scoped configurator', async () => {
		scopeSet = { kind: 'groups', groupIds: ['alpha'] };
		await renderTemplatesPage();
		for (const name of [
			'New template',
			'Add step',
			'Duplicate',
			'Delete',
			'Rename Standard Arrival',
			'Edit Initial counseling',
			'Delete Initial counseling',
			'Reorder Initial counseling'
		]) {
			expect(screen.queryByRole('button', { name })).toBeNull();
		}
		expect(screen.getByText('Initial counseling')).toBeTruthy();
	});

	it('renames a template in place with the pencil and saves its description', async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValue(
				Response.json({ ...standardArrival, name: 'Standard Arrival 2', description: 'New description' })
			);
		vi.stubGlobal('fetch', fetchMock);
		await renderTemplatesPage();

		await fireEvent.click(screen.getByRole('button', { name: 'Rename Standard Arrival' }));
		const name = screen.getByRole('textbox', { name: 'Name' }) as HTMLInputElement;
		expect(name.value).toBe('Standard Arrival');
		await waitFor(() => expect(document.activeElement).toBe(name));
		await fireEvent.input(name, { target: { value: 'Standard Arrival 2' } });
		await fireEvent.input(screen.getByRole('textbox', { name: 'Description' }), {
			target: { value: 'New description' }
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Save template' }));

		await waitFor(() => expect(screen.getByRole('heading', { name: 'Standard Arrival 2' })).toBeTruthy());
		expect(requestBody(fetchMock)).toEqual({
			id: 'template-1',
			name: 'Standard Arrival 2',
			description: 'New description'
		});
		expect(screen.getByText('New description')).toBeTruthy();
		await waitFor(() =>
			expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Rename Standard Arrival 2' }))
		);
	});

	it('saves a step edit that switches its type and clears what the new type does not use', async () => {
		const saved = step('step-1', 'Initial counseling', 0, {
			description: 'Bring orders',
			stepType: 'paperwork',
			stages: ['Submitted', 'Reviewed']
		});
		const fetchMock = vi.fn().mockResolvedValue(Response.json(saved));
		vi.stubGlobal('fetch', fetchMock);
		await renderTemplatesPage();

		await fireEvent.click(screen.getByRole('button', { name: 'Edit Initial counseling' }));
		await fireEvent.input(screen.getByRole('textbox', { name: 'Instructions' }), { target: { value: 'Bring orders' } });
		await fireEvent.click(screen.getByRole('radio', { name: 'Paperwork' }));
		for (const stage of ['Submitted', 'Reviewed']) {
			await fireEvent.input(screen.getByRole('textbox', { name: 'Stage name' }), { target: { value: stage } });
			await fireEvent.click(screen.getByRole('button', { name: 'Add stage' }));
		}
		await fireEvent.click(screen.getByRole('button', { name: 'Save step' }));

		await waitFor(() => expect(screen.queryByRole('group', { name: 'Editing step' })).toBeNull());
		expect(requestBody(fetchMock)).toEqual({
			id: 'step-1',
			name: 'Initial counseling',
			description: 'Bring orders',
			stepType: 'paperwork',
			trainingTypeId: null,
			stages: ['Submitted', 'Reviewed']
		});
		expect(screen.getByText('Submitted → Reviewed')).toBeTruthy();
		expect(screen.getAllByText('Paperwork').length).toBeGreaterThan(0);
	});

	it('moves a step with the arrow keys on its grip, announces the position and saves the order', async () => {
		const first = step('step-1', 'First step', 0);
		const second = step('step-2', 'Second step', 1);
		const fetchMock = vi.fn().mockResolvedValue(
			Response.json([
				{ ...second, sortOrder: 0 },
				{ ...first, sortOrder: 1 }
			])
		);
		vi.stubGlobal('fetch', fetchMock);
		await renderTemplatesPage({ templateSteps: [first, second] });

		const grip = screen.getByRole('button', { name: 'Reorder First step' });
		grip.focus();
		await fireEvent.keyDown(grip, { key: 'ArrowDown' });

		await waitFor(() =>
			expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Reorder First step' }))
		);
		const steps = within(screen.getByRole('list', { name: 'Steps' })).getAllByRole('listitem');
		expect(steps.map((item) => item.textContent)).toEqual([
			expect.stringContaining('Second step'),
			expect.stringContaining('First step')
		]);
		const announcements = screen.getAllByRole('status').map((node) => node.textContent?.trim());
		expect(announcements).toContain('First step moved to position 2 of 2');
		expect(fetchMock.mock.calls[0][0]).toBe('/org/org-1/api/onboarding-template-steps/reorder');
		expect(requestBody(fetchMock)).toEqual({ templateId: 'template-1', orderedStepIds: ['step-2', 'step-1'] });
	});

	describe('active packets', () => {
		const alpha = packet('packet-1', 'person-1');
		const bravo = packet('packet-2', 'person-2');

		it('says how many packets use the template and reports one result when all sync', async () => {
			const fetchMock = vi.fn().mockImplementation(async () => Response.json({ templateId: 'template-1', steps: [] }));
			vi.stubGlobal('fetch', fetchMock);
			await renderTemplatesPage({ activePacketCounts: { 'template-1': 2 }, packets: [alpha, bravo] });

			expect(screen.getByText('2 active packets use this template')).toBeTruthy();
			expect(
				screen.getByText('Added or removed steps reach them when you sync. Progress on steps that stay is kept.')
			).toBeTruthy();
			await fireEvent.click(screen.getByRole('button', { name: 'Sync active packets' }));

			await waitFor(() =>
				expect(
					within(screen.getByRole('group', { name: 'Active packets' }))
						.getByRole('status')
						.textContent?.trim()
				).toBe('Synced 2 packets')
			);
			expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
				'/org/org-1/api/onboarding-resync',
				'/org/org-1/api/onboarding-resync'
			]);
			expect(fetchMock.mock.calls.map((_, call) => requestBody(fetchMock, call).onboardingId).sort()).toEqual([
				'packet-1',
				'packet-2'
			]);
		});

		it('syncs only the packets the member may manage and names the rest', async () => {
			scopeSet = { kind: 'groups', groupIds: ['alpha'] };
			const fetchMock = vi.fn();
			vi.stubGlobal('fetch', fetchMock);
			await renderTemplatesPage({ activePacketCounts: { 'template-1': 2 }, packets: [alpha, bravo] });

			await fireEvent.click(screen.getByRole('button', { name: 'Sync active packets' }));

			await waitFor(() =>
				expect(
					within(screen.getByRole('group', { name: 'Active packets' }))
						.getByRole('status')
						.textContent?.trim()
				).toBe('Synced 0 of 2. 2 are outside your access.')
			);
			expect(fetchMock).not.toHaveBeenCalled();
		});
	});

	it('duplicates a template, shares the copy with the board and keeps it when Templates reopens', async () => {
		const fetchMock = vi.fn().mockResolvedValue({
			ok: true,
			json: () =>
				Promise.resolve({
					template: {
						id: 'template-copy',
						orgId: 'org-1',
						name: 'Standard Arrival Copy',
						description: 'Default packet',
						createdAt: '2026-01-02T00:00:00.000Z'
					},
					templateSteps: [step('step-copy', 'Initial counseling', 0, { templateId: 'template-copy' })]
				})
		});
		vi.stubGlobal('fetch', fetchMock);
		const view = await renderTemplatesPage();

		await fireEvent.click(screen.getByRole('button', { name: 'Duplicate' }));

		await waitFor(() => expect(screen.getAllByText('Standard Arrival Copy').length).toBeGreaterThan(0));
		expect(screen.getByRole('heading', { name: 'Standard Arrival Copy' })).toBeTruthy();
		expect(fetchMock).toHaveBeenCalledWith('/org/org-1/api/onboarding-templates/template-1/duplicate', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: expect.stringMatching(/^\{"requestId":"[0-9a-f-]{36}"\}$/)
		});
		expect(onboardingTemplateStore.orgId).toBe('org-1');
		expect(onboardingTemplateStore.templates.map((template) => template.id)).toContain('template-copy');
		expect(onboardingTemplateStore.allSteps.map((item) => item.id)).toContain('step-copy');

		await view.reopen();
		expect(screen.getByRole('grid', { name: 'Onboarding templates' }).textContent).toContain('Standard Arrival Copy');
		expect(onboardingTemplateStore.templates.map((template) => template.id)).toContain('template-copy');
	});

	it('offers a retry after a lost Duplicate answer, even after a reload, and shows the copy once', async () => {
		const source = { ...standardArrival, id: '00000000-0000-4000-a000-000000000301' };
		const copy = { ...standardArrival, id: '00000000-0000-4000-a000-000000000302', name: 'Standard Arrival Copy' };
		const fetchMock = vi
			.fn()
			.mockRejectedValueOnce(new TypeError('fetch failed'))
			.mockResolvedValue(Response.json({ template: copy, templateSteps: [] }));
		vi.stubGlobal('fetch', fetchMock);
		await renderTemplatesPage({ templates: [source], templateSteps: [] });

		await fireEvent.click(screen.getByRole('button', { name: 'Duplicate' }));
		await screen.findByText('Copy not confirmed');

		cleanup();
		await renderTemplatesPage({ templates: [source, copy], templateSteps: [] });
		expect(screen.getByText(/couldn't confirm the copy of Standard Arrival/)).toBeTruthy();
		await fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

		await waitFor(() => expect(screen.queryByText('Copy not confirmed')).toBeNull());
		const [firstBody, retryBody] = fetchMock.mock.calls.map(([, init]) => init.body);
		expect(retryBody).toBe(firstBody);
		expect(onboardingTemplateStore.templates.map((template) => template.id)).toEqual([source.id, copy.id]);
		expect(localStorage.length).toBe(0);
	});
});
