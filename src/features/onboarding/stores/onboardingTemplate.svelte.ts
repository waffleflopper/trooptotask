import { untrack } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';
import type { TrainingTypeLabel } from '$features/training/contracts';
import { getBrowserLocalStorage } from '$lib/utils/browserStorage';
import type { SnapshotRead, SnapshotTarget } from '$lib/stores/core';
import type {
	OnboardingStepType,
	OnboardingTemplate,
	OnboardingTemplatesSnapshot,
	OnboardingTemplateStep
} from '../contracts';

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface OnboardingTemplateWorkspaceData {
	templates: OnboardingTemplate[];
	templateSteps: OnboardingTemplateStep[];
	trainingTypes: TrainingTypeLabel[];
}

export interface OnboardingTemplateWorkspaceOrganization {
	orgId: string;
	actorId: string;
	routeSegment: string;
	canConfigure: boolean;
	/** Only an Organization owner or admin may choose the default template. */
	canSetDefault: boolean;
}

export interface OnboardingTemplateDraft {
	name: string;
	description: string;
}

export interface OnboardingTemplateStepDraft {
	name: string;
	description: string;
	stepType: OnboardingStepType;
	trainingTypeId: string | null;
	stages: string[];
}

export type OnboardingTemplateDeleteTarget = {
	type: 'template' | 'step';
	id: string;
	name: string;
};

export type OnboardingTemplateWorkspaceErrorCode =
	| 'validation'
	| 'read_only'
	| 'policy_denied'
	| 'not_found'
	| 'conflict'
	| 'network'
	| 'invalid_json'
	| 'storage'
	| 'server';

export interface OnboardingTemplateWorkspaceError {
	code: OnboardingTemplateWorkspaceErrorCode;
	message: string;
}

export type OnboardingTemplateWorkspaceResult<T = void> =
	| { ok: true; value: T }
	| { ok: false; error: OnboardingTemplateWorkspaceError };

export interface CreateTemplateInput {
	name: string;
	description: string | null;
}

export interface UpdateTemplateInput extends CreateTemplateInput {
	id: string;
}

export interface CreateStepInput {
	templateId: string;
	name: string;
	description: string | null;
	stepType: OnboardingStepType;
	trainingTypeId: string | null;
	stages: string[] | null;
	sortOrder: number;
}

export interface UpdateStepInput extends Omit<CreateStepInput, 'templateId' | 'sortOrder'> {
	id: string;
}

export interface DuplicateTemplateResponse {
	template: OnboardingTemplate;
	templateSteps: OnboardingTemplateStep[];
}

export interface PendingTemplateDuplicate {
	requestId: string;
	sourceTemplateId: string;
	sourceName: string;
	createdAt: string;
}

export type PendingTemplateDuplicateStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

export interface OnboardingTemplateWorkspaceAdapter {
	createTemplate(input: CreateTemplateInput): Promise<OnboardingTemplateWorkspaceResult<OnboardingTemplate>>;
	updateTemplate(input: UpdateTemplateInput): Promise<OnboardingTemplateWorkspaceResult<OnboardingTemplate>>;
	deleteTemplate(id: string): Promise<OnboardingTemplateWorkspaceResult<{ success: true }>>;
	/** A null template clears the default. */
	setDefaultTemplate(
		templateId: string | null
	): Promise<OnboardingTemplateWorkspaceResult<{ templateId: string | null }>>;
	duplicateTemplate(
		sourceTemplateId: string,
		requestId: string
	): Promise<OnboardingTemplateWorkspaceResult<DuplicateTemplateResponse>>;
	createStep(input: CreateStepInput): Promise<OnboardingTemplateWorkspaceResult<OnboardingTemplateStep>>;
	updateStep(input: UpdateStepInput): Promise<OnboardingTemplateWorkspaceResult<OnboardingTemplateStep>>;
	deleteStep(id: string): Promise<OnboardingTemplateWorkspaceResult<{ stepId: string }>>;
	reorderSteps(
		templateId: string,
		orderedStepIds: string[]
	): Promise<OnboardingTemplateWorkspaceResult<OnboardingTemplateStep[]>>;
}

export interface OnboardingTemplateWorkspaceModel {
	templates: OnboardingTemplate[];
	selectedTemplate: OnboardingTemplate | null;
	selectedTemplateSteps: OnboardingTemplateStep[];
	trainingTypes: TrainingTypeLabel[];
	canMutate: boolean;
	canSetDefault: boolean;
	templateActionDisabled: boolean;
	settingDefault: boolean;
	creatingTemplate: boolean;
	editingTemplate: boolean;
	addingStep: boolean;
	editingStepId: string | null;
	mobileDetailOpen: boolean;
	savingTemplate: boolean;
	savingStep: boolean;
	duplicatingTemplateId: string | null;
	pendingDuplicates: PendingTemplateDuplicate[];
	confirmDelete: OnboardingTemplateDeleteTarget | null;
	error: OnboardingTemplateWorkspaceError | null;
	stepTrainingTypeLabel: string;
	canSaveTemplate: boolean;
	canSaveStep: boolean;
	stepDraftDirty: boolean;
}

let hydratedTemplates = $state.raw<OnboardingTemplate[]>([]);
let hydratedSteps = $state.raw<OnboardingTemplateStep[]>([]);
let hydratedOrgId = $state('');
let activeTemplateId = $state<string | null>(null);
let hydrationVersion = $state(0);

export const onboardingTemplateStore = {
	get templates() {
		return [...hydratedTemplates].sort((a, b) => a.name.localeCompare(b.name));
	},

	get orgId() {
		return hydratedOrgId;
	},

	get activeTemplateId() {
		return activeTemplateId;
	},

	get list() {
		return this.allSteps.filter((step) => step.templateId === activeTemplateId);
	},

	get allSteps() {
		return [...hydratedSteps].sort((a, b) => a.sortOrder - b.sortOrder);
	},

	get hydrationVersion() {
		return hydrationVersion;
	},

	load(templates: OnboardingTemplate[], steps: OnboardingTemplateStep[], orgId: string) {
		onboardingTemplateStore.publish(templates, steps, orgId);
		hydrationVersion += 1;
	},

	/** Records saved Templates edits without counting as a new workspace snapshot. */
	publish(templates: OnboardingTemplate[], steps: OnboardingTemplateStep[], orgId: string) {
		hydratedTemplates = [...templates];
		hydratedSteps = [...steps];
		hydratedOrgId = orgId;

		const currentActive = untrack(() => activeTemplateId);
		const stillValid = templates.some((template) => template.id === currentActive);
		if (!stillValid) {
			activeTemplateId = templates.length > 0 ? templates[0].id : null;
		}
	},

	setActiveTemplate(id: string) {
		activeTemplateId = id;
	},

	getById(id: string) {
		return hydratedSteps.find((step) => step.id === id);
	}
};

export function createOnboardingTemplateWorkspace(input: {
	organization: OnboardingTemplateWorkspaceOrganization;
	data: OnboardingTemplateWorkspaceData;
	adapter?: OnboardingTemplateWorkspaceAdapter;
	storage?: PendingTemplateDuplicateStorage | null;
}): OnboardingTemplateWorkspace {
	const storage = input.storage === undefined ? getBrowserLocalStorage() : input.storage;
	const workspace = new OnboardingTemplateWorkspace(input.organization, input.data, input.adapter, storage);
	if (!input.adapter) {
		workspace.setAdapter(createOnboardingTemplateWorkspaceHttpAdapter(() => workspace.organization.routeSegment));
	}
	return workspace;
}

export function createOnboardingTemplateWorkspaceHttpAdapter(
	routeSegment: string | (() => string),
	fetchImpl: FetchLike = fetch
): OnboardingTemplateWorkspaceAdapter {
	const routeUrl = (path: string) =>
		`/org/${typeof routeSegment === 'function' ? routeSegment() : routeSegment}${path}`;

	return {
		createTemplate(input) {
			return requestJson(fetchImpl, routeUrl('/api/onboarding-templates'), {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(input)
			});
		},
		updateTemplate(input) {
			return requestJson(fetchImpl, routeUrl('/api/onboarding-templates'), {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(input)
			});
		},
		deleteTemplate(id) {
			return requestJson(fetchImpl, routeUrl('/api/onboarding-templates'), {
				method: 'DELETE',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ id })
			});
		},
		setDefaultTemplate(templateId) {
			return requestJson(fetchImpl, routeUrl('/api/onboarding-templates/default'), {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ templateId })
			});
		},
		duplicateTemplate(sourceTemplateId, requestId) {
			return requestJson(fetchImpl, routeUrl(`/api/onboarding-templates/${sourceTemplateId}/duplicate`), {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ requestId })
			});
		},
		createStep(input) {
			return requestJson(fetchImpl, routeUrl('/api/onboarding-template-steps'), {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(input)
			});
		},
		updateStep(input) {
			return requestJson(fetchImpl, routeUrl('/api/onboarding-template-steps'), {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(input)
			});
		},
		deleteStep(id) {
			return requestJson(fetchImpl, routeUrl('/api/onboarding-template-steps'), {
				method: 'DELETE',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ id })
			});
		},
		reorderSteps(templateId, orderedStepIds) {
			return requestJson(fetchImpl, routeUrl('/api/onboarding-template-steps/reorder'), {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ templateId, orderedStepIds })
			});
		}
	};
}

export class OnboardingTemplateWorkspace {
	organization = $state<OnboardingTemplateWorkspaceOrganization>({
		orgId: '',
		actorId: '',
		routeSegment: '',
		canConfigure: false,
		canSetDefault: false
	});
	templateDraft = $state<OnboardingTemplateDraft>(emptyTemplateDraft());
	stepDraft = $state<OnboardingTemplateStepDraft>(emptyStepDraft());
	newStageName = $state('');

	#templates = $state.raw<OnboardingTemplate[]>([]);
	#steps = $state.raw<OnboardingTemplateStep[]>([]);
	#trainingTypes = $state.raw<TrainingTypeLabel[]>([]);
	#selectedTemplateId = $state<string | null>(null);
	#creatingTemplate = $state(false);
	#editingTemplate = $state(false);
	#mobileDetailOpen = $state(false);
	#addingStep = $state(false);
	#editingStepId = $state<string | null>(null);
	#confirmDelete = $state<OnboardingTemplateDeleteTarget | null>(null);
	#savingTemplate = $state(false);
	#savingStep = $state(false);
	#settingDefault = $state(false);
	#duplicatingTemplateId = $state<string | null>(null);
	#duplicatingRequestId = $state<string | null>(null);
	#pendingDuplicates = $state.raw<PendingTemplateDuplicate[]>([]);
	#storage: PendingTemplateDuplicateStorage | null;
	#error = $state<OnboardingTemplateWorkspaceError | null>(null);
	#adapter!: OnboardingTemplateWorkspaceAdapter;
	#organizationRevision = 0;
	#stepDraftBaseline = '';
	#reorderingTemplates = new SvelteSet<string>();
	#stepEditorSession = 0;

	constructor(
		organization: OnboardingTemplateWorkspaceOrganization,
		data: OnboardingTemplateWorkspaceData,
		adapter?: OnboardingTemplateWorkspaceAdapter,
		storage: PendingTemplateDuplicateStorage | null = null
	) {
		this.organization = { ...organization };
		this.#storage = storage;
		this.#pendingDuplicates = readPendingDuplicates(storage, this.pendingDuplicateScope);
		this.replaceData(data);
		if (adapter) {
			this.#adapter = adapter;
		}
	}

	setAdapter(adapter: OnboardingTemplateWorkspaceAdapter): void {
		this.#adapter = adapter;
	}

	private get adapter(): OnboardingTemplateWorkspaceAdapter {
		return this.#adapter;
	}

	get steps(): OnboardingTemplateStep[] {
		return this.#steps;
	}

	get model(): OnboardingTemplateWorkspaceModel {
		return {
			templates: this.orderedTemplates,
			selectedTemplate: this.selectedTemplate,
			selectedTemplateSteps: this.selectedTemplateSteps,
			trainingTypes: this.trainingTypes,
			canMutate: this.canMutate,
			canSetDefault: this.canSetDefault,
			templateActionDisabled: this.templateActionDisabled,
			settingDefault: this.#settingDefault,
			creatingTemplate: this.#creatingTemplate,
			editingTemplate: this.#editingTemplate,
			addingStep: this.#addingStep,
			editingStepId: this.#editingStepId,
			mobileDetailOpen: this.#mobileDetailOpen,
			savingTemplate: this.#savingTemplate,
			savingStep: this.#savingStep,
			duplicatingTemplateId: this.#duplicatingTemplateId,
			pendingDuplicates: this.canMutate
				? this.#pendingDuplicates.filter((pending) => pending.requestId !== this.#duplicatingRequestId)
				: [],
			confirmDelete: this.#confirmDelete,
			error: this.#error,
			stepTrainingTypeLabel: this.stepTrainingTypeLabel,
			canSaveTemplate: this.canSaveTemplate,
			canSaveStep: this.canSaveStep,
			stepDraftDirty: this.stepDraftDirty
		};
	}

	get orderedTemplates(): OnboardingTemplate[] {
		return [...this.#templates].sort((a, b) => a.name.localeCompare(b.name));
	}

	get selectedTemplate(): OnboardingTemplate | null {
		if (this.#creatingTemplate) return null;
		if (this.#selectedTemplateId) {
			const selected = this.#templates.find((template) => template.id === this.#selectedTemplateId);
			if (selected) return selected;
		}
		return this.orderedTemplates[0] ?? null;
	}

	get selectedTemplateSteps(): OnboardingTemplateStep[] {
		const selected = this.selectedTemplate;
		if (!selected) return [];
		return this.#steps.filter((step) => step.templateId === selected.id).sort((a, b) => a.sortOrder - b.sortOrder);
	}

	get trainingTypes(): TrainingTypeLabel[] {
		return this.#trainingTypes;
	}

	/** Types a step can name: not archived, except the one this step already uses. */
	get stepTrainingTypeChoices(): TrainingTypeLabel[] {
		return this.#trainingTypes.filter((type) => !type.archivedAt || type.id === this.stepDraft.trainingTypeId);
	}

	get canMutate(): boolean {
		return this.organization.canConfigure;
	}

	get canSetDefault(): boolean {
		return this.canMutate && this.organization.canSetDefault;
	}

	get templateActionDisabled(): boolean {
		return (
			this.#settingDefault ||
			this.#creatingTemplate ||
			this.#editingTemplate ||
			this.#addingStep ||
			!!this.#editingStepId ||
			!!this.#duplicatingTemplateId
		);
	}

	get canSaveTemplate(): boolean {
		return this.canMutate && this.templateDraft.name.trim().length > 0 && !this.#savingTemplate;
	}

	get canSaveStep(): boolean {
		if (!this.canMutate || !this.stepDraft.name.trim() || this.#savingStep) return false;
		if (this.stepDraft.stepType === 'training') return !!this.stepDraft.trainingTypeId;
		return true;
	}

	/** True when the open step form (new or edited) differs from what it opened with. */
	get stepDraftDirty(): boolean {
		if (!this.#addingStep && !this.#editingStepId) return false;
		return this.newStageName.trim() !== '' || JSON.stringify(this.stepDraft) !== this.#stepDraftBaseline;
	}

	get stepTrainingTypeLabel(): string {
		const type = this.#trainingTypes.find((item) => item.id === this.stepDraft.trainingTypeId);
		if (!type) return 'Select training type';
		return type.archivedAt ? `${type.name} (archived)` : type.name;
	}

	replaceOrganization(organization: OnboardingTemplateWorkspaceOrganization): void {
		const changed =
			this.organization.orgId !== organization.orgId ||
			this.organization.actorId !== organization.actorId ||
			this.organization.canConfigure !== organization.canConfigure ||
			this.organization.canSetDefault !== organization.canSetDefault;
		if (changed) {
			this.#organizationRevision += 1;
			this.#templates = [];
			this.#steps = [];
			this.#trainingTypes = [];
			this.#selectedTemplateId = null;
			this.cancelTemplateEdit();
			this.cancelAddStep();
			this.cancelEditStep();
			this.cancelDelete();
			this.#mobileDetailOpen = false;
			this.#savingStep = false;
			this.#settingDefault = false;
			this.#duplicatingTemplateId = null;
			this.#duplicatingRequestId = null;
		}
		this.organization = { ...organization };
		if (changed) this.#pendingDuplicates = readPendingDuplicates(this.#storage, this.pendingDuplicateScope);
	}

	replaceData(data: OnboardingTemplateWorkspaceData): void {
		this.#templates = [...data.templates];
		this.#steps = [...data.templateSteps];
		this.#trainingTypes = [...data.trainingTypes];
		if (this.#selectedTemplateId && !this.#templates.some((template) => template.id === this.#selectedTemplateId)) {
			this.#selectedTemplateId = null;
		}
	}

	selectTemplate(id: string): void {
		this.#error = null;
		if (this.templateActionDisabled) return;
		this.#selectedTemplateId = id;
		this.#mobileDetailOpen = true;
		this.cancelAddStep();
		this.cancelEditStep();
	}

	startCreateTemplate(): void {
		this.#error = null;
		if (!this.canMutate || this.templateActionDisabled) return;
		this.cancelAddStep();
		this.cancelEditStep();
		this.#selectedTemplateId = null;
		this.templateDraft = emptyTemplateDraft();
		this.#creatingTemplate = true;
		this.#editingTemplate = false;
		this.#mobileDetailOpen = true;
	}

	startEditTemplate(id?: string): void {
		this.#error = null;
		const selected = id ? this.#templates.find((template) => template.id === id) : this.selectedTemplate;
		if (!selected || !this.canMutate || this.templateActionDisabled) return;
		this.cancelAddStep();
		this.cancelEditStep();
		this.#selectedTemplateId = selected.id;
		this.templateDraft = {
			name: selected.name,
			description: selected.description ?? ''
		};
		this.#creatingTemplate = false;
		this.#editingTemplate = true;
		this.#mobileDetailOpen = true;
	}

	cancelTemplateEdit(): void {
		this.#error = null;
		const wasCreating = this.#creatingTemplate;
		this.#creatingTemplate = false;
		this.#editingTemplate = false;
		this.#savingTemplate = false;
		this.templateDraft = emptyTemplateDraft();
		if (wasCreating) this.#mobileDetailOpen = false;
	}

	async saveTemplate(): Promise<OnboardingTemplateWorkspaceResult<OnboardingTemplate>> {
		if (!this.canSaveTemplate) return validationError('Template name is required');
		const revision = this.#organizationRevision;
		this.#savingTemplate = true;
		this.#error = null;
		try {
			if (this.#creatingTemplate) {
				const result = await this.adapter.createTemplate({
					name: this.templateDraft.name.trim(),
					description: normalizedDescription(this.templateDraft.description)
				});
				if (revision !== this.#organizationRevision) return organizationChanged();
				if (!result.ok) return this.rememberError(result);
				this.#templates = [...this.#templates, result.value];
				this.#selectedTemplateId = result.value.id;
				this.#creatingTemplate = false;
				this.#mobileDetailOpen = true;
				this.templateDraft = emptyTemplateDraft();
				this.syncHydratedStore();
				return result;
			}

			const selected = this.selectedTemplate;
			if (!selected) return validationError('Select a template before saving');
			const result = await this.adapter.updateTemplate({
				id: selected.id,
				name: this.templateDraft.name.trim(),
				description: normalizedDescription(this.templateDraft.description)
			});
			if (revision !== this.#organizationRevision) return organizationChanged();
			if (!result.ok) return this.rememberError(result);
			this.#templates = this.#templates.map((template) => (template.id === result.value.id ? result.value : template));
			this.#editingTemplate = false;
			this.templateDraft = emptyTemplateDraft();
			this.syncHydratedStore();
			return result;
		} finally {
			if (revision === this.#organizationRevision) this.#savingTemplate = false;
		}
	}

	/** Makes the template the Organization's default, or clears the default when `templateId` is null. */
	async setDefaultTemplate(templateId: string | null): Promise<OnboardingTemplateWorkspaceResult> {
		if (!this.canSetDefault || this.templateActionDisabled)
			return this.rememberError({
				ok: false,
				error: { code: 'read_only', message: 'Only an Organization admin can set the default template' }
			});
		const revision = this.#organizationRevision;
		this.#settingDefault = true;
		this.#error = null;
		try {
			const result = await this.adapter.setDefaultTemplate(templateId);
			if (revision !== this.#organizationRevision) return organizationChanged();
			if (!result.ok) return this.rememberError(result);
			this.#templates = this.#templates.map((template) => ({
				...template,
				isDefault: template.id === result.value.templateId
			}));
			this.syncHydratedStore();
			return { ok: true, value: undefined };
		} finally {
			if (revision === this.#organizationRevision) this.#settingDefault = false;
		}
	}

	requestDelete(target: OnboardingTemplateDeleteTarget): void {
		this.#error = null;
		if (!this.canMutate) return;
		this.#confirmDelete = target;
	}

	cancelDelete(): void {
		this.#error = null;
		this.#confirmDelete = null;
	}

	async confirmDelete(): Promise<OnboardingTemplateWorkspaceResult> {
		this.#error = null;
		if (!this.canMutate)
			return this.rememberError({
				ok: false,
				error: { code: 'read_only', message: 'Onboarding configuration is read-only' }
			});
		const target = this.#confirmDelete;
		if (!target) return { ok: true, value: undefined };
		return target.type === 'template' ? this.deleteTemplate(target.id) : this.deleteStep(target.id);
	}

	async duplicateTemplate(id?: string): Promise<OnboardingTemplateWorkspaceResult<DuplicateTemplateResponse>> {
		const selected = id ? this.#templates.find((template) => template.id === id) : this.selectedTemplate;
		if (!selected || !this.canMutate || this.templateActionDisabled)
			return validationError('Select a template to duplicate');
		this.#error = null;
		const pending =
			this.#pendingDuplicates.find((item) => item.sourceTemplateId === selected.id) ??
			this.savePendingDuplicate(newPendingDuplicate(selected));
		if (!pending)
			return this.rememberError({
				ok: false,
				error: {
					code: 'storage',
					message:
						'This browser could not save the copy request, so nothing was copied. Allow site storage and try again.'
				}
			});
		return this.sendDuplicate(pending);
	}

	async retryDuplicate(requestId: string): Promise<OnboardingTemplateWorkspaceResult<DuplicateTemplateResponse>> {
		const pending = this.#pendingDuplicates.find((item) => item.requestId === requestId);
		if (!pending || !this.canMutate || this.templateActionDisabled) return validationError('Select a copy to retry');
		this.#error = null;
		return this.sendDuplicate(pending);
	}

	startAddStep(): void {
		this.#error = null;
		if (!this.selectedTemplate || !this.canMutate || this.#creatingTemplate || this.#editingTemplate) return;
		this.cancelEditStep();
		this.stepDraft = emptyStepDraft();
		this.newStageName = '';
		this.#stepDraftBaseline = JSON.stringify(this.stepDraft);
		this.#stepEditorSession += 1;
		this.#addingStep = true;
	}

	cancelAddStep(): void {
		this.#error = null;
		this.#stepEditorSession += 1;
		this.#addingStep = false;
		this.stepDraft = emptyStepDraft();
		this.newStageName = '';
	}

	startEditStep(step: OnboardingTemplateStep): void {
		this.#error = null;
		if (!this.canMutate || this.#creatingTemplate || this.#editingTemplate) return;
		this.cancelAddStep();
		this.#stepEditorSession += 1;
		this.#editingStepId = step.id;
		this.stepDraft = {
			name: step.name,
			description: step.description ?? '',
			stepType: step.stepType,
			trainingTypeId: step.trainingTypeId,
			stages: step.stages ? [...step.stages] : []
		};
		this.#stepDraftBaseline = JSON.stringify(this.stepDraft);
		this.newStageName = '';
	}

	cancelEditStep(): void {
		this.#error = null;
		this.#stepEditorSession += 1;
		this.#editingStepId = null;
		this.stepDraft = emptyStepDraft();
		this.newStageName = '';
	}

	async saveStep(): Promise<OnboardingTemplateWorkspaceResult<OnboardingTemplateStep>> {
		if (!this.canSaveStep) return validationError('Complete the step fields before saving');
		const selected = this.selectedTemplate;
		if (!selected) return validationError('Select a template before saving a step');

		const revision = this.#organizationRevision;
		const session = this.#stepEditorSession;
		this.#savingStep = true;
		this.#error = null;
		try {
			const input = this.buildStepInput();
			if (this.#addingStep) {
				const nextOrder = this.nextStepSortOrder();
				const result = await this.adapter.createStep({
					templateId: selected.id,
					...input,
					sortOrder: nextOrder
				});
				if (revision !== this.#organizationRevision) return organizationChanged();
				if (!result.ok) return this.rememberError(result);
				this.#steps = [...this.#steps, result.value];
				if (session === this.#stepEditorSession) this.cancelAddStep();
				this.syncHydratedStore();
				return result;
			}

			if (!this.#editingStepId) return validationError('Select a step before saving');
			const result = await this.adapter.updateStep({
				id: this.#editingStepId,
				...input
			});
			if (revision !== this.#organizationRevision) return organizationChanged();
			if (!result.ok) return this.rememberError(result);
			// The answer predates any reorder made meanwhile, so the position shown stays.
			this.#steps = this.#steps.map((step) =>
				step.id === result.value.id ? { ...result.value, sortOrder: step.sortOrder } : step
			);
			if (session === this.#stepEditorSession) this.cancelEditStep();
			this.syncHydratedStore();
			return result;
		} finally {
			if (revision === this.#organizationRevision) this.#savingStep = false;
		}
	}

	/** Moves a step to `toIndex` at once and saves the order, folding moves made while that template's save is in flight into the next one. */
	async reorderStep(stepId: string, toIndex: number): Promise<OnboardingTemplateWorkspaceResult> {
		this.#error = null;
		if (!this.canMutate)
			return this.rememberError({
				ok: false,
				error: { code: 'read_only', message: 'Onboarding configuration is read-only' }
			});
		const selected = this.selectedTemplate;
		if (!selected) return validationError('Select a template before reordering steps');
		const ordered = this.selectedTemplateSteps;
		const from = ordered.findIndex((item) => item.id === stepId);
		if (from < 0) return validationError('Select a step before reordering');
		const target = Math.max(0, Math.min(toIndex, ordered.length - 1));
		if (target === from) return { ok: true, value: undefined };

		const templateId = selected.id;
		const next = [...ordered];
		next.splice(target, 0, ...next.splice(from, 1));
		const confirmed = Object.fromEntries(ordered.map((item) => [item.id, item.sortOrder]));
		const sortOrders = Object.fromEntries(next.map((item, index) => [item.id, index]));
		this.#steps = this.#steps.map((item) =>
			item.id in sortOrders ? { ...item, sortOrder: sortOrders[item.id] } : item
		);
		this.syncHydratedStore();
		if (this.#reorderingTemplates.has(templateId)) return { ok: true, value: undefined };

		this.#reorderingTemplates.add(templateId);
		const revision = this.#organizationRevision;
		const orderedIds = () =>
			this.#steps
				.filter((item) => item.templateId === templateId)
				.sort((a, b) => a.sortOrder - b.sortOrder)
				.map((item) => item.id);
		const applyOrders = (orders: Record<string, number>) => {
			this.#steps = this.#steps.map((item) => (item.id in orders ? { ...item, sortOrder: orders[item.id] } : item));
			this.syncHydratedStore();
		};
		try {
			let saved = confirmed;
			for (;;) {
				const sent = orderedIds();
				const result = await this.adapter.reorderSteps(templateId, sent);
				if (revision !== this.#organizationRevision) return organizationChanged();
				if (!result.ok) {
					applyOrders(saved);
					return this.rememberError(result);
				}
				// Only the positions are the server's to acknowledge; names and fields saved meanwhile stay.
				const acknowledged = Object.fromEntries(result.value.map((item) => [item.id, item.sortOrder]));
				saved = { ...saved, ...acknowledged };
				if (orderedIds().join() === sent.join()) {
					applyOrders(acknowledged);
					return { ok: true, value: undefined };
				}
			}
		} finally {
			this.#reorderingTemplates.delete(templateId);
		}
	}

	addStage(): void {
		const stage = this.newStageName.trim();
		if (!stage) return;
		this.stepDraft.stages = [...this.stepDraft.stages, stage];
		this.newStageName = '';
	}

	removeStage(index: number): void {
		this.stepDraft.stages = this.stepDraft.stages.filter((_, itemIndex) => itemIndex !== index);
	}

	moveStage(from: number, to: number): void {
		const target = Math.max(0, Math.min(to, this.stepDraft.stages.length - 1));
		if (from < 0 || from >= this.stepDraft.stages.length || target === from) return;
		const copy = [...this.stepDraft.stages];
		copy.splice(target, 0, ...copy.splice(from, 1));
		this.stepDraft.stages = copy;
	}

	closeMobileDetail(): void {
		if (this.#creatingTemplate || this.#editingTemplate) this.cancelTemplateEdit();
		this.#mobileDetailOpen = false;
	}

	getTemplateSummary(template: OnboardingTemplate, activePackets = 0): string {
		const stepCount = this.#steps.filter((step) => step.templateId === template.id).length;
		const steps = `${stepCount} step${stepCount === 1 ? '' : 's'}`;
		const packets =
			activePackets > 0 ? `${activePackets} active packet${activePackets === 1 ? '' : 's'}` : 'no active packets';
		return `${template.isDefault ? 'Default · ' : ''}${steps} · ${packets}`;
	}

	private async deleteTemplate(templateId: string): Promise<OnboardingTemplateWorkspaceResult> {
		const revision = this.#organizationRevision;
		const result = await this.adapter.deleteTemplate(templateId);
		if (revision !== this.#organizationRevision) return organizationChanged();
		if (!result.ok) return this.rememberError(result);
		this.#templates = this.#templates.filter((template) => template.id !== templateId);
		this.#steps = this.#steps.filter((step) => step.templateId !== templateId);
		if (this.#selectedTemplateId === templateId) {
			this.#selectedTemplateId = null;
			this.cancelTemplateEdit();
		}
		this.#mobileDetailOpen = false;
		this.#confirmDelete = null;
		this.syncHydratedStore();
		return { ok: true, value: undefined };
	}

	private async deleteStep(stepId: string): Promise<OnboardingTemplateWorkspaceResult> {
		const revision = this.#organizationRevision;
		const result = await this.adapter.deleteStep(stepId);
		if (revision !== this.#organizationRevision) return organizationChanged();
		if (!result.ok) return this.rememberError(result);
		this.#steps = this.#steps.filter((step) => step.id !== stepId);
		if (this.#editingStepId === stepId) this.cancelEditStep();
		this.#confirmDelete = null;
		this.syncHydratedStore();
		return { ok: true, value: undefined };
	}

	private async sendDuplicate(
		pending: PendingTemplateDuplicate
	): Promise<OnboardingTemplateWorkspaceResult<DuplicateTemplateResponse>> {
		const revision = this.#organizationRevision;
		const key = this.pendingDuplicateScope + pending.requestId;
		this.#duplicatingTemplateId = pending.sourceTemplateId;
		this.#duplicatingRequestId = pending.requestId;
		try {
			const result = await this.adapter.duplicateTemplate(pending.sourceTemplateId, pending.requestId);
			const settled = result.ok || result.error.code === 'conflict' || result.error.code === 'not_found';
			if (settled) removeStoredItem(this.#storage, key);
			if (revision !== this.#organizationRevision) return organizationChanged();
			if (settled)
				this.#pendingDuplicates = this.#pendingDuplicates.filter((item) => item.requestId !== pending.requestId);
			if (!result.ok) return this.rememberError(result);
			const { template, templateSteps } = result.value;
			const stepIds = templateSteps.map((step) => step.id);
			this.#templates = [...this.#templates.filter((item) => item.id !== template.id), template];
			this.#steps = [
				...this.#steps.filter((step) => step.templateId !== template.id && !stepIds.includes(step.id)),
				...templateSteps
			];
			this.#selectedTemplateId = template.id;
			this.#mobileDetailOpen = true;
			this.syncHydratedStore();
			return result;
		} finally {
			if (revision === this.#organizationRevision) {
				this.#duplicatingTemplateId = null;
				this.#duplicatingRequestId = null;
			}
		}
	}

	private savePendingDuplicate(pending: PendingTemplateDuplicate): PendingTemplateDuplicate | null {
		const scope = this.pendingDuplicateScope;
		if (!this.#storage || !scope) return null;
		try {
			this.#storage.setItem(scope + pending.requestId, JSON.stringify(pending));
		} catch {
			return null;
		}
		this.#pendingDuplicates = [...this.#pendingDuplicates, pending];
		return pending;
	}

	private get pendingDuplicateScope(): string {
		const { actorId, orgId } = this.organization;
		return actorId && orgId ? `${PENDING_DUPLICATE_PREFIX}:${actorId}:${orgId}:` : '';
	}

	private buildStepInput(): Omit<CreateStepInput, 'templateId' | 'sortOrder'> {
		return {
			name: this.stepDraft.name.trim(),
			description: normalizedDescription(this.stepDraft.description),
			stepType: this.stepDraft.stepType,
			trainingTypeId: this.stepDraft.stepType === 'training' ? this.stepDraft.trainingTypeId : null,
			stages: this.stepDraft.stepType === 'paperwork' && this.stepDraft.stages.length > 0 ? this.stepDraft.stages : null
		};
	}

	private nextStepSortOrder(): number {
		const steps = this.selectedTemplateSteps;
		return steps.length > 0 ? Math.max(...steps.map((step) => step.sortOrder)) + 1 : 0;
	}

	private rememberError<T>(
		result: Extract<OnboardingTemplateWorkspaceResult<T>, { ok: false }>
	): OnboardingTemplateWorkspaceResult<T> {
		this.#error = result.error;
		return result;
	}

	private syncHydratedStore(): void {
		if (hydratedOrgId !== this.organization.orgId) return;
		hydratedTemplates = [...this.#templates];
		hydratedSteps = [...this.#steps];
		if (!activeTemplateId || !hydratedTemplates.some((template) => template.id === activeTemplateId)) {
			activeTemplateId = hydratedTemplates[0]?.id ?? null;
		}
	}
}

const PENDING_DUPLICATE_PREFIX = 't2t:onboarding-template-duplicate:v1';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function newPendingDuplicate(source: OnboardingTemplate): PendingTemplateDuplicate {
	return {
		requestId: crypto.randomUUID(),
		sourceTemplateId: source.id,
		sourceName: source.name,
		createdAt: new Date().toISOString()
	};
}

function readPendingDuplicates(
	storage: PendingTemplateDuplicateStorage | null,
	scope: string
): PendingTemplateDuplicate[] {
	if (!storage || !scope) return [];
	try {
		const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter(
			(key): key is string => !!key?.startsWith(scope)
		);
		const pending: PendingTemplateDuplicate[] = [];
		for (const key of keys) {
			const record = parsePendingDuplicate(storage.getItem(key));
			if (record && key === scope + record.requestId) pending.push(record);
			else removeStoredItem(storage, key);
		}
		return pending.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
	} catch {
		return [];
	}
}

function parsePendingDuplicate(text: string | null): PendingTemplateDuplicate | null {
	let value: unknown;
	try {
		value = JSON.parse(text ?? '');
	} catch {
		return null;
	}
	if (!value || typeof value !== 'object') return null;
	const { requestId, sourceTemplateId, sourceName, createdAt } = value as Record<string, unknown>;
	if (
		typeof requestId !== 'string' ||
		!UUID_PATTERN.test(requestId) ||
		typeof sourceTemplateId !== 'string' ||
		!UUID_PATTERN.test(sourceTemplateId) ||
		typeof sourceName !== 'string' ||
		typeof createdAt !== 'string'
	)
		return null;
	return { requestId, sourceTemplateId, sourceName, createdAt };
}

function removeStoredItem(storage: PendingTemplateDuplicateStorage | null, key: string): boolean {
	try {
		storage?.removeItem(key);
		return true;
	} catch {
		return false;
	}
}

function emptyTemplateDraft(): OnboardingTemplateDraft {
	return { name: '', description: '' };
}

function emptyStepDraft(): OnboardingTemplateStepDraft {
	return {
		name: '',
		description: '',
		stepType: 'checkbox',
		trainingTypeId: null,
		stages: []
	};
}

function normalizedDescription(value: string): string | null {
	const trimmed = value.trim();
	return trimmed || null;
}

function organizationChanged<T>(): OnboardingTemplateWorkspaceResult<T> {
	return { ok: false, error: { code: 'conflict', message: 'Organization changed while the request was pending' } };
}

function validationError<T>(message: string): OnboardingTemplateWorkspaceResult<T> {
	return {
		ok: false,
		error: {
			code: 'validation',
			message
		}
	};
}

async function requestJson<T>(
	fetchImpl: FetchLike,
	url: string,
	init: RequestInit
): Promise<OnboardingTemplateWorkspaceResult<T>> {
	try {
		const response = await fetchImpl(url, init);
		if (!response.ok) {
			const text = await response.text();
			let message = text || 'Request failed';
			try {
				const body = JSON.parse(text);
				message = typeof body?.message === 'string' ? body.message : 'Request failed';
			} catch {
				// Plain-text error responses remain readable.
			}
			return {
				ok: false,
				error: {
					code: errorCodeForStatus(response.status),
					message
				}
			};
		}
		try {
			return { ok: true, value: (await response.json()) as T };
		} catch (error) {
			return {
				ok: false,
				error: {
					code: 'invalid_json',
					message: error instanceof Error && error.message ? error.message : 'Invalid JSON'
				}
			};
		}
	} catch {
		return {
			ok: false,
			error: {
				code: 'network',
				message: 'Network request failed'
			}
		};
	}
}

function errorCodeForStatus(status: number): OnboardingTemplateWorkspaceErrorCode {
	if (status === 403) return 'policy_denied';
	if (status === 404) return 'not_found';
	if (status === 409) return 'conflict';
	if (status >= 400 && status < 500) return 'validation';
	return 'server';
}

export const onboardingTemplateSnapshots = {
	get orgId() {
		return onboardingTemplateStore.orgId;
	},
	get loadVersion() {
		return onboardingTemplateStore.hydrationVersion;
	},
	beginSnapshot: (): SnapshotRead<OnboardingTemplatesSnapshot> => ({
		apply: ({ templates, steps }, orgId) => onboardingTemplateStore.load(templates, steps, orgId),
		close() {}
	}),
	unload: () => onboardingTemplateStore.load([], [], '')
} satisfies SnapshotTarget<OnboardingTemplatesSnapshot>;
