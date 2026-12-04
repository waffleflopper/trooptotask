import type { ConfirmedChangesByTab } from '$lib/utils/laneSnapshot';
import type { LaneSnapshot } from '$lib/utils/laneSnapshot';
import type { AdvisoryGroupScope } from '$lib/access/memberAccessShape';
import type { FeatureLanePolicyAction, PolicyResource } from '$lib/access/policyEvaluator';

export interface OnboardingPageAccess {
	readonly orgId: string;
	readonly orgUrlSegment?: string;
	readonly scopeSet: AdvisoryGroupScope;
	readonly affordanceForFeatureAction: (
		action: FeatureLanePolicyAction,
		resource?: PolicyResource
	) => { readonly allowed: boolean; readonly visible: boolean };
}

import type { Group, OrganizationRankCatalogEntry } from '$features/personnel/contracts';
import type { TrainingTypeLabel } from '$features/training/contracts';
import type { NoteAuthorLabels } from './onboardingNoteAuthors';
import type { Personnel } from '$features/personnel/contracts';
export { projectOnboardingTrainingSteps } from './onboardingTrainingProjection';
export { getProgress } from './onboardingProgress';
export { clockLabel, summarizePacket } from './onboardingStatus';
import type {
	OnboardingTemplate,
	OnboardingTemplateStep,
	PersonnelOnboarding,
	OnboardingStepNote,
	OnboardingStatus
} from './onboarding.types';
export type {
	OnboardingTemplate,
	OnboardingTemplateStep,
	PersonnelOnboarding,
	OnboardingStepType,
	OnboardingStepProgress,
	OnboardingStepNote,
	OnboardingStatus,
	OnboardingBootstrapMode,
	PersonnelOnboardingSummary
} from './onboarding.types';

export interface OnboardingCalendarMarkersPort {
	listActivePersonnelIds(orgId: string): Promise<string[]>;
}

export const ONBOARDING_WORKSPACE_LANE_KEY = 'onboarding' as const;
export interface OnboardingBootstrap {
	onboardingTemplates: OnboardingTemplate[];
	onboardingTemplateSteps: OnboardingTemplateStep[];
	onboardings: PersonnelOnboarding[];
	personnel: Personnel[];
	groups: Group[];
	trainingTypes: TrainingTypeLabel[];
	rankCatalog: OrganizationRankCatalogEntry[];
	rankCatalogUnavailable: boolean;
	typicalDaysToFinish: number | null;
	noteAuthors: NoteAuthorLabels;
	archiveRetentionMonths: number | null;
}
export type OnboardingWorkspaceData = OnboardingBootstrap;
export const START_ONBOARDING_BATCH_LIMIT = 100;

export const ALREADY_ONBOARDING = 'already_onboarding';
export type StartOnboardingOutcome =
	| { personnelId: string; outcome: 'started'; onboarding: PersonnelOnboarding }
	| { personnelId: string; outcome: 'already_onboarding' }
	| { personnelId: string; outcome: 'failed'; message: string };
export interface StartOnboardingBatchResult {
	results: StartOnboardingOutcome[];
}
export interface OnboardingStartOptions extends Pick<OnboardingBootstrap, 'rankCatalog' | 'rankCatalogUnavailable'> {
	templates: OnboardingTemplate[];
	hasTemplateSteps: boolean;
}
export interface OnboardingTemplatesSnapshot {
	templates: OnboardingTemplate[];
	steps: OnboardingTemplateStep[];
}
export interface OnboardingWorkspaceHydration {
	orgId: string;
	confirmedChangesByTab: ConfirmedChangesByTab;
	personnel: LaneSnapshot<Personnel[]>;
	groups: LaneSnapshot<Group[]>;
	trainingTypes: LaneSnapshot<TrainingTypeLabel[]>;
	onboardingTemplates: LaneSnapshot<OnboardingTemplatesSnapshot>;
	onboardings: LaneSnapshot<PersonnelOnboarding[]>;
}
export interface OnboardingWorkspaceResult {
	laneKey: typeof ONBOARDING_WORKSPACE_LANE_KEY;
	data: OnboardingWorkspaceData;
	hydration: OnboardingWorkspaceHydration;
}
export interface OnboardingWorkspaceRouteData {
	[ONBOARDING_WORKSPACE_LANE_KEY]: {
		data: Promise<OnboardingWorkspaceResult>;
	};
}

export interface OnboardingReconciliationStepRow {
	id: string;
	onboarding_id: string;
	template_step_id: string | null;
	step_name: string;
	step_type: string;
	training_type_id: string | null;
	stages: string[] | null;
	sort_order: number;
	completed: boolean;
	current_stage: string | null;
	notes: Array<{ text: string; timestamp: string; userId: string }>;
	active: boolean;
	progress_changed_at: string;
}

export interface OnboardingReconciliationResult {
	onboarding_id: string;
	template_id: string;
	old_template_id: string | null;
	steps: OnboardingReconciliationStepRow[];
}

export interface OnboardingReconciliationPort {
	reconcile(
		organizationId: string,
		onboardingId: string,
		newTemplateId: string | null
	): Promise<OnboardingReconciliationResult>;
}

export interface OnboardingNoteAppendResult {
	id: string;
	notes: OnboardingStepNote[];
}

export interface OnboardingNoteAppendPort {
	append(organizationId: string, stepId: string, text: string): Promise<OnboardingNoteAppendResult>;
}

export type OnboardingLifecycleTransition =
	| { kind: 'cancel'; at: string }
	| { kind: 'complete'; at: string }
	| { kind: 'reopen' };

export interface OnboardingLifecycleTransitionResult {
	id: string;
	status: OnboardingStatus;
	cancelled_at: string | null;
	completed_at: string | null;
	incomplete?: readonly [{ count: number }];
}

export interface OnboardingLifecycleTransitionPort {
	transition(
		organizationId: string,
		onboardingId: string,
		command: OnboardingLifecycleTransition
	): Promise<OnboardingLifecycleTransitionResult | null>;
}

export interface OnboardingInactiveStepRemovalPort {
	remove(organizationId: string, stepId: string): Promise<{ id: string } | null>;
}

export interface OnboardingStartStepSnapshot extends Pick<
	OnboardingReconciliationStepRow,
	'step_name' | 'step_type' | 'training_type_id' | 'stages' | 'sort_order' | 'completed'
> {
	template_step_id: string;
}

export interface OnboardingPacketCreationInput {
	personnelId: string;
	templateId: string;
	startedAt: string;
	steps: OnboardingStartStepSnapshot[];
}

export interface OnboardingPacketCreationResult {
	onboarding: {
		id: string;
		personnel_id: string;
		template_id: string;
		status: OnboardingStatus;
		started_at: string;
		completed_at: string | null;
		cancelled_at: string | null;
	};
	steps: OnboardingReconciliationStepRow[];
}

export interface OnboardingPacketCreationPort {
	create(organizationId: string, input: OnboardingPacketCreationInput): Promise<OnboardingPacketCreationResult>;
}

export type { OnboardingSupportReader } from './supportReadTypes';

export type {
	OnboardingCatalogPersistence,
	OnboardingWorkflowPersistence,
	DuplicatedOnboardingTemplate,
	OnboardingTemplateData,
	OnboardingTemplateStepData,
	PreparedOnboardingTemplateStep,
	SavedOnboardingTemplate,
	SavedOnboardingTemplateStep,
	SavedOnboardingProgress,
	OnboardingPacketReference,
	OnboardingProgressReference
} from './persistenceContracts';
