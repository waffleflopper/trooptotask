import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	createOnboardingTemplateWorkspace,
	createOnboardingTemplateWorkspaceHttpAdapter,
	onboardingTemplateStore,
	type DuplicateTemplateResponse,
	type OnboardingTemplateWorkspaceAdapter,
	type OnboardingTemplateWorkspaceResult,
	type PendingTemplateDuplicateStorage
} from './onboardingTemplate.svelte';
import type { OnboardingTemplate, OnboardingTemplateStep } from '../contracts';
import type { TrainingType } from '$features/training/contracts';

const template: OnboardingTemplate = {
	id: 'template-1',
	orgId: 'org-1',
	name: 'Standard Arrival',
	description: 'Default packet',
	createdAt: '2026-01-01T00:00:00.000Z',
	isDefault: false
};

const alternateTemplate: OnboardingTemplate = {
	id: 'template-2',
	orgId: 'org-1',
	name: 'Leadership Arrival',
	description: null,
	createdAt: '2026-01-03T00:00:00.000Z',
	isDefault: false
};

const steps: OnboardingTemplateStep[] = [
	{
		id: 'step-a',
		templateId: template.id,
		name: 'Initial counseling',
		description: null,
		stepType: 'checkbox',
		trainingTypeId: null,
		stages: null,
		sortOrder: 0
	},
	{
		id: 'step-b',
		templateId: template.id,
		name: 'Access packet',
		description: null,
		stepType: 'paperwork',
		trainingTypeId: null,
		stages: ['Draft', 'Filed'],
		sortOrder: 1
	}
];

const trainingTypes: TrainingType[] = [
	{
		id: 'training-cpr',
		name: 'CPR',
		description: null,
		expirationMonths: 12,
		warningDaysYellow: 60,
		warningDaysOrange: 30,
		appliesToRoles: [],
		appliesToMos: [],
		appliesToRanks: [],
		excludedRoles: [],
		excludedMos: [],
		excludedRanks: [],
		color: '#2563eb',
		sortOrder: 0,
		expirationDateOnly: false,
		canBeExempted: true,
		exemptPersonnelIds: [],
		isOptional: false,
		archivedAt: null
	}
];

afterEach(() => {
	onboardingTemplateStore.load([], [], '');
});

describe('OnboardingTemplateWorkspace', () => {
	it('sends the duplicate request id in the body', async () => {
		const fetchImpl = vi.fn(async () => Response.json({ template, templateSteps: [] }));
		const adapter = createOnboardingTemplateWorkspaceHttpAdapter('org-1', fetchImpl);

		await adapter.duplicateTemplate(SOURCE_ID, 'request-1');

		expect(fetchImpl).toHaveBeenCalledWith(`/org/org-1/api/onboarding-templates/${SOURCE_ID}/duplicate`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ requestId: 'request-1' })
		});
	});

	it('reads the current route segment when the default adapter makes requests', async () => {
		let routeSegment = 'org-alpha';
		const fetchImpl = vi.fn(async () => Response.json(template));
		const adapter = createOnboardingTemplateWorkspaceHttpAdapter(() => routeSegment, fetchImpl);

		await adapter.createTemplate({ name: 'Arrival', description: null });
		routeSegment = 'org-bravo';
		await adapter.updateTemplate({ id: template.id, name: 'Arrival Updated', description: null });

		expect(fetchImpl).toHaveBeenNthCalledWith(1, '/org/org-alpha/api/onboarding-templates', expect.anything());
		expect(fetchImpl).toHaveBeenNthCalledWith(2, '/org/org-bravo/api/onboarding-templates', expect.anything());
	});
});

describe('Paperwork stage list', () => {
	it('refuses a stage name that is already in the list, so each name stands for one position', () => {
		const workspace = makeWorkspace();
		workspace.startAddStep();
		workspace.stepDraft.stepType = 'paperwork';
		workspace.newStageName = 'Submitted';
		workspace.addStage();
		workspace.newStageName = ' Submitted ';
		expect(workspace.stageNameRepeats).toBe(true);
		workspace.addStage();
		expect(workspace.stepDraft.stages).toEqual(['Submitted']);
		workspace.newStageName = 'Approved';
		expect(workspace.stageNameRepeats).toBe(false);
		workspace.addStage();
		expect(workspace.stepDraft.stages).toEqual(['Submitted', 'Approved']);
	});
});

describe('Template steps that share a sort order', () => {
	const tied = (id: string): OnboardingTemplateStep => ({ ...steps[0], id, name: `Step ${id}`, sortOrder: 4 });
	const after: OnboardingTemplateStep = { ...steps[1], id: 'step-z', sortOrder: 5 };

	it.each([
		['a first', [tied('step-a'), tied('step-b'), after]],
		['b first', [tied('step-b'), tied('step-a'), after]],
		['after first', [after, tied('step-b'), tied('step-a')]]
	])('are listed by id, whichever order they were loaded in (%s)', (_label, loaded) => {
		const workspace = makeWorkspace(undefined, { templates: [template], templateSteps: loaded, trainingTypes });
		expect(workspace.selectedTemplateSteps.map((step) => step.id)).toEqual(['step-a', 'step-b', 'step-z']);
		onboardingTemplateStore.load([template], loaded, template.id);
		expect(onboardingTemplateStore.allSteps.map((step) => step.id)).toEqual(['step-a', 'step-b', 'step-z']);
		expect(onboardingTemplateStore.list.map((step) => step.id)).toEqual(['step-a', 'step-b', 'step-z']);
	});
});

function makeWorkspace(
	overrides: Partial<OnboardingTemplateWorkspaceAdapter> = {},
	data = { templates: [template], templateSteps: steps, trainingTypes },
	storage: PendingTemplateDuplicateStorage | null = null,
	actorId = 'actor-1',
	canSetDefault = false
) {
	return createOnboardingTemplateWorkspace({
		organization: { orgId: 'org-1', actorId, routeSegment: 'org-1', canConfigure: true, canSetDefault },
		data,
		storage,
		adapter: {
			createTemplate: vi.fn(),
			updateTemplate: vi.fn(),
			deleteTemplate: vi.fn(),
			duplicateTemplate: vi.fn(),
			createStep: vi.fn(),
			updateStep: vi.fn(),
			deleteStep: vi.fn(),
			reorderSteps: vi.fn(),
			...overrides
		} as OnboardingTemplateWorkspaceAdapter
	});
}

const SOURCE_ID = '00000000-0000-4000-a000-000000000301';
const source: OnboardingTemplate = { ...template, id: SOURCE_ID, name: 'Arrival' };
const copy: OnboardingTemplate = { ...template, id: '00000000-0000-4000-a000-000000000302', name: 'Arrival Copy' };
const copyStep: OnboardingTemplateStep = { ...steps[0], id: 'copy-step', templateId: copy.id };
const sourceData = { templates: [source], templateSteps: [], trainingTypes };
const copied: OnboardingTemplateWorkspaceResult<DuplicateTemplateResponse> = {
	ok: true,
	value: { template: copy, templateSteps: [copyStep] }
};
const lost: OnboardingTemplateWorkspaceResult<DuplicateTemplateResponse> = {
	ok: false,
	error: { code: 'network', message: 'Network request failed' }
};

function memoryStorage(): PendingTemplateDuplicateStorage & { items: Map<string, string> } {
	const items = new Map<string, string>();
	return {
		items,
		get length() {
			return items.size;
		},
		key: (index) => [...items.keys()][index] ?? null,
		getItem: (key) => items.get(key) ?? null,
		setItem: (key, value) => void items.set(key, value),
		removeItem: (key) => void items.delete(key)
	};
}

function duplicateWith(...answers: OnboardingTemplateWorkspaceResult<DuplicateTemplateResponse>[]) {
	const duplicateTemplate = vi.fn(async (_sourceTemplateId: string, _requestId: string) => answers.shift() ?? copied);
	return { duplicateTemplate, requestIds: () => duplicateTemplate.mock.calls.map(([, requestId]) => requestId) };
}

describe('Duplicate whose answer was lost', () => {
	it('keeps the request through a reload and retries it with the same id, showing the copy once', async () => {
		const storage = memoryStorage();
		const first = duplicateWith(lost);
		const before = makeWorkspace({ duplicateTemplate: first.duplicateTemplate }, sourceData, storage);

		await expect(before.duplicateTemplate(SOURCE_ID)).resolves.toEqual(lost);
		const [requestId] = first.requestIds();
		expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
		expect(before.model.pendingDuplicates).toEqual([
			{ requestId, sourceTemplateId: SOURCE_ID, sourceName: 'Arrival', createdAt: expect.any(String) }
		]);

		const retry = duplicateWith(copied);
		const after = makeWorkspace(
			{ duplicateTemplate: retry.duplicateTemplate },
			{ templates: [source, copy], templateSteps: [copyStep], trainingTypes },
			storage
		);
		expect(after.model.pendingDuplicates.map((pending) => pending.requestId)).toEqual([requestId]);
		await expect(after.retryDuplicate(requestId)).resolves.toEqual(copied);

		expect(retry.duplicateTemplate).toHaveBeenCalledWith(SOURCE_ID, requestId);
		expect(after.model.templates.map((item) => item.name)).toEqual(['Arrival', 'Arrival Copy']);
		expect(after.steps).toEqual([copyStep]);
		expect(after.model.selectedTemplate).toEqual(copy);
		expect(after.model.pendingDuplicates).toEqual([]);
		expect(storage.items.size).toBe(0);
	});

	it('shows a pending copy only to the actor and Organization that asked for it', async () => {
		const storage = memoryStorage();
		await makeWorkspace(
			{ duplicateTemplate: duplicateWith(lost).duplicateTemplate },
			sourceData,
			storage
		).duplicateTemplate(SOURCE_ID);
		const otherActor = makeWorkspace({}, sourceData, storage, 'actor-2');
		expect(otherActor.model.pendingDuplicates).toEqual([]);

		const workspace = makeWorkspace({}, sourceData, storage);
		workspace.replaceOrganization({
			orgId: 'org-2',
			actorId: 'actor-1',
			routeSegment: 'org-2',
			canConfigure: true,
			canSetDefault: false
		});
		expect(workspace.model.pendingDuplicates).toEqual([]);
		workspace.replaceOrganization({
			orgId: 'org-1',
			actorId: 'actor-2',
			routeSegment: 'org-1',
			canConfigure: true,
			canSetDefault: false
		});
		expect(workspace.model.pendingDuplicates).toEqual([]);
		workspace.replaceOrganization({
			orgId: 'org-1',
			actorId: 'actor-1',
			routeSegment: 'org-1',
			canConfigure: true,
			canSetDefault: false
		});
		expect(workspace.model.pendingDuplicates.map((pending) => pending.sourceName)).toEqual(['Arrival']);
		workspace.replaceOrganization({
			orgId: 'org-1',
			actorId: 'actor-1',
			routeSegment: 'org-1',
			canConfigure: false,
			canSetDefault: false
		});
		expect(workspace.model.pendingDuplicates).toEqual([]);
	});

	it('keeps a request answered after an Organization switch out of the new Organization', async () => {
		const storage = memoryStorage();
		let answer!: (result: OnboardingTemplateWorkspaceResult<DuplicateTemplateResponse>) => void;
		const workspace = makeWorkspace(
			{ duplicateTemplate: () => new Promise((done) => (answer = done)) },
			sourceData,
			storage
		);
		const pending = workspace.duplicateTemplate(SOURCE_ID);
		workspace.replaceOrganization({
			orgId: 'org-2',
			actorId: 'actor-1',
			routeSegment: 'org-2',
			canConfigure: true,
			canSetDefault: false
		});
		workspace.replaceData({ templates: [], templateSteps: [], trainingTypes: [] });
		answer(copied);

		await expect(pending).resolves.toMatchObject({ ok: false, error: { code: 'conflict' } });
		expect(workspace.model.templates).toEqual([]);
		expect(storage.items.size).toBe(0);
	});
});

describe('default template', () => {
	const both = { templates: [template, alternateTemplate], templateSteps: steps, trainingTypes };
	const answered =
		(templateId: string | null) =>
		async (): Promise<OnboardingTemplateWorkspaceResult<{ templateId: string | null }>> => ({
			ok: true,
			value: { templateId }
		});

	it('moves the default to the chosen template and clears the old one', async () => {
		const setDefaultTemplate = vi.fn(answered(alternateTemplate.id));
		const workspace = makeWorkspace(
			{ setDefaultTemplate },
			{ ...both, templates: [{ ...template, isDefault: true }, alternateTemplate] },
			null,
			'actor-1',
			true
		);

		await expect(workspace.setDefaultTemplate(alternateTemplate.id)).resolves.toEqual({ ok: true, value: undefined });

		expect(setDefaultTemplate).toHaveBeenCalledWith(alternateTemplate.id);
		expect(Object.fromEntries(workspace.model.templates.map((item) => [item.id, item.isDefault]))).toEqual({
			[template.id]: false,
			[alternateTemplate.id]: true
		});
		expect(workspace.model.settingDefault).toBe(false);
	});

	it('sends nothing when the member is not an Organization admin', async () => {
		const setDefaultTemplate = vi.fn(answered(template.id));
		const workspace = makeWorkspace({ setDefaultTemplate }, both);

		expect(workspace.model.canSetDefault).toBe(false);
		await expect(workspace.setDefaultTemplate(template.id)).resolves.toMatchObject({
			ok: false,
			error: { code: 'read_only' }
		});
		expect(setDefaultTemplate).not.toHaveBeenCalled();
	});

	it('ignores an answer that arrives after the Organization changed', async () => {
		let answer!: (result: OnboardingTemplateWorkspaceResult<{ templateId: string | null }>) => void;
		const workspace = makeWorkspace(
			{ setDefaultTemplate: () => new Promise((done) => (answer = done)) },
			both,
			null,
			'actor-1',
			true
		);

		const pending = workspace.setDefaultTemplate(alternateTemplate.id);
		expect(workspace.model.settingDefault).toBe(true);
		workspace.replaceOrganization({
			orgId: 'org-2',
			actorId: 'actor-1',
			routeSegment: 'org-2',
			canConfigure: true,
			canSetDefault: true
		});
		workspace.replaceData({ templates: [], templateSteps: [], trainingTypes: [] });
		answer({ ok: true, value: { templateId: alternateTemplate.id } });

		await expect(pending).resolves.toMatchObject({ ok: false, error: { code: 'conflict' } });
		expect(workspace.model.templates).toEqual([]);
		expect(workspace.model.settingDefault).toBe(false);
	});
});
