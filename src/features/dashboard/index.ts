export { default as DashboardPageView } from './components/DashboardPageView.svelte';
export {
	createDashboardScreenModel,
	type DashboardScreenModel,
	type DashboardStoreSources
} from './read-model/dashboardScreenModel.svelte';
export type { DashboardPageData } from './contracts';
export {
	overlayDashboardRecords,
	overlayDashboardSummary,
	putDashboardRecord,
	retireTrainingCompletions,
	type DashboardPageUpdates,
	type DashboardRecordChange,
	type DashboardRecordOverlay
} from './dashboardPageUpdates';
export { DASHBOARD_SECTIONS } from './sections/dashboardSectionRegistry';
export { createDashboardAccess, type DashboardAccess } from './sections/dashboardAccess';

export { dashboardWorkspaceLane, getDashboardWorkspace, setDashboardWorkspace } from './dashboardWorkspaceLane';
export { DashboardTaskingsSource } from './taskingsSource.svelte';
export { DashboardAdminAttentionSource } from './adminAttentionSource.svelte';
