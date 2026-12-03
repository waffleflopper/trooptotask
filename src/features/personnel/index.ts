export { personnelStore, rosterStore, personnelRosterSnapshots, createPersonnel } from './stores/personnel.svelte';
export type { RosterReadStore } from './stores/personnel.svelte';
export { groupsStore, groupCatalogSnapshots } from './stores/groups.svelte';
export { pinnedGroupsStore, pinnedGroupsSnapshots } from './stores/pinnedGroups.svelte';

export { PersonnelPageContext } from './contexts/PersonnelPageContext.svelte';
export type { PersonnelPageData, RosterPreferences } from './contexts/PersonnelPageContext.svelte';
export { RosterSignals } from './rosterSignals.svelte';
export { default as GroupStructureEditor } from './components/GroupStructureEditor.svelte';

export { acknowledgeAwardTracking } from './utils/awardTracking';

/** Keep the roster's dialogs lazy while exposing their consumed Web entry. */
export function loadPersonnelModals() {
	return import('./components/PersonnelModals.svelte');
}

export { getPersonnelWorkspace, setPersonnelWorkspace } from './personnelWorkspaceLane';
export { provideDataSheetEditSession } from './workspace/dataSheetEditSession.svelte';
export { createPersonnelImportLane } from './import/personnelImportLane';
export { retainImportData, type ImportData } from './import/retainedImportData.svelte';
export { lastFirstSplitter } from './import/personnelImportColumns';
export { rosterPersonReference } from './import/personMatching';
export { readinessDrawerFromSearch } from './readinessDrawerTarget';
export { alsoChecked, attentionRows, uncheckedSources } from './personnelAttentionView';
export type { ReadinessDrawerTarget } from './readinessDrawerTarget';

export type { PersonnelPageAccess } from './contracts';
