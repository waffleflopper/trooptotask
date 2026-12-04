export type {
	OnboardingStepType,
	OnboardingStatus,
	OnboardingTemplate,
	OnboardingTemplateStep,
	OnboardingStepNote,
	OnboardingStepProgress,
	PersonnelOnboarding
} from './contracts';

export { onboardingTrainingTypes } from './stores/onboardingTrainingTypes.svelte';
export { onboardingStore } from './stores/onboarding.svelte';
export { loadOnboardingStartOptions, startOnboardingPackets } from './onboardingRequests';
export type { OnboardingStartOptions, StartOnboardingBatchResult, StartOnboardingOutcome } from './contracts';
export { createOnboardingTemplateWorkspace, onboardingTemplateStore } from './stores/onboardingTemplate.svelte';
export type {
	OnboardingTemplateDeleteTarget,
	OnboardingTemplateWorkspaceAdapter,
	OnboardingTemplateWorkspaceData,
	OnboardingTemplateWorkspaceModel,
	OnboardingTemplateWorkspaceOrganization,
	OnboardingTemplateWorkspaceResult
} from './stores/onboardingTemplate.svelte';

export { OnboardingPageContext, MODAL_IDS } from './contexts/OnboardingPageContext.svelte';

export { default as TemplateHeader } from './components/templates/TemplateHeader.svelte';
export { default as TemplateSteps } from './components/templates/TemplateSteps.svelte';
export { default as TemplateSyncNotice } from './components/templates/TemplateSyncNotice.svelte';
export { describeTemplateSync, syncTemplatePackets } from './templateSync';
export { noteAuthorLookup } from './onboardingNoteAuthors';

export { onboardingWorkspaceLane, getOnboardingWorkspace, setOnboardingWorkspace } from './onboardingWorkspaceLane';

export { default as OnboardingActiveView } from './components/OnboardingActiveView.svelte';
export { default as OnboardingHistoryPage } from './components/OnboardingHistoryPage.svelte';
export { default as PersonnelOnboardingLine } from './components/PersonnelOnboardingLine.svelte';

export function loadOnboardingModals() {
	return import('./components/OnboardingModals.svelte');
}

export function loadStartOnboardingModal() {
	return import('./components/StartOnboardingModal.svelte');
}

export type { OnboardingPageAccess } from './contracts';
