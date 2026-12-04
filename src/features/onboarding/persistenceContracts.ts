import type {
	OnboardingTemplate,
	OnboardingTemplateStep,
	OnboardingStepType,
	OnboardingStatus,
	PersonnelOnboarding,
	OnboardingBootstrapMode
} from './onboarding.types';

export type SavedOnboardingTemplate = OnboardingTemplate;

export type SavedOnboardingTemplateStep = OnboardingTemplateStep & {
	organization_id: string;
	created_at: string;
};

export interface OnboardingTemplateData {
	name: string;
	description: string | null;
}

export interface OnboardingTemplateStepData {
	templateId: string;
	name: string;
	description: string | null;
	stepType: OnboardingStepType;
	trainingTypeId: string | null;
	stages: string[] | null;
	sortOrder: number;
}

export type PreparedOnboardingTemplateStep = OnboardingTemplateStepData & {
	id?: string;
};

export interface DuplicatedOnboardingTemplate {
	template: SavedOnboardingTemplate;
	steps: SavedOnboardingTemplateStep[];
	created: boolean;
}

export interface OnboardingCatalogPersistence {
	listTemplates(): Promise<SavedOnboardingTemplate[]>;
	listSteps(templateId?: string): Promise<SavedOnboardingTemplateStep[]>;
	findTemplate(id: string): Promise<SavedOnboardingTemplate | null>;
	findTemplateByName(name: string): Promise<SavedOnboardingTemplate | null>;
	findStep(id: string): Promise<SavedOnboardingTemplateStep | null>;
	findStepByTemplateAndName(templateId: string, name: string): Promise<SavedOnboardingTemplateStep | null>;
	hasAnyTemplate(): Promise<boolean>;
	createTemplate(data: OnboardingTemplateData): Promise<SavedOnboardingTemplate>;
	updateTemplate(id: string, data: Partial<OnboardingTemplateData>): Promise<SavedOnboardingTemplate>;
	duplicateTemplate(sourceTemplateId: string, requestId: string): Promise<DuplicatedOnboardingTemplate>;
	setDefaultTemplate(templateId: string | null): Promise<void>;
	deleteTemplate(id: string): Promise<boolean>;
	createStep(data: PreparedOnboardingTemplateStep): Promise<SavedOnboardingTemplateStep>;
	updateStep(
		id: string,
		data: Partial<Omit<OnboardingTemplateStepData, 'sortOrder'>>
	): Promise<SavedOnboardingTemplateStep>;
	reorderSteps(templateId: string, orderedStepIds: readonly string[]): Promise<SavedOnboardingTemplateStep[]>;
	deleteStep(id: string): Promise<void>;
}

export interface OnboardingPacketReference {
	id: string;
	personnelId: string;
	status: OnboardingStatus;
	templateId: string | null;
}

export interface OnboardingProgressReference {
	id: string;
	onboardingId: string;
	stepName: string;
	stepType: OnboardingStepType;
	stages: string[] | null;
	completed: boolean;
	currentStage: string | null;
	active: boolean;
}

export interface SavedOnboardingProgress {
	id: string;
	onboardingId: string;
	stepName: string;
	stepType: OnboardingStepType;
	completed: boolean;
	currentStage: string | null;
	progressChangedAt: string;
}

export interface OnboardingCompletion {
	startedAt: string;
	completedAt: string;
}

export interface OnboardingWorkflowPersistence {
	listPackets(mode: OnboardingBootstrapMode): Promise<PersonnelOnboarding[]>;
	listCompletionsSince(since: string): Promise<OnboardingCompletion[]>;
	listSavedActivePackets(): Promise<PersonnelOnboarding[]>;
	listActivePacketPersonnelIds(personnelIds?: readonly string[]): Promise<string[]>;
	findPacketReference(id: string): Promise<OnboardingPacketReference | null>;
	findStepReference(id: string): Promise<OnboardingProgressReference | null>;
	findLatestPacketForPersonnel(personnelId: string): Promise<PersonnelOnboarding | null>;
	saveCheckboxCompletion(stepId: string, completed: boolean): Promise<SavedOnboardingProgress>;
	savePaperworkProgress(stepId: string, currentStage: string, completed: boolean): Promise<SavedOnboardingProgress>;
	countActivePacketsByTemplate(): Promise<Record<string, number>>;
}
