import { tick, untrack } from 'svelte';
import { SvelteMap, SvelteSet, SvelteURLSearchParams } from 'svelte/reactivity';
import { goto } from '$app/navigation';
import { resolve } from '$app/paths';
import { page } from '$app/state';
import { trainingTypesStore } from '$features/training/stores/trainingTypes.svelte';
import { trainingViewsStore } from '$features/training/stores/trainingViews.svelte';
import { personnelTrainingsStore } from '$features/training/stores/personnelTrainings.svelte';
import { trainingRankCatalogStore } from '$features/training/stores/rankCatalog.svelte';
import { rosterStore } from '$features/personnel';
import { getTrainingStats } from '$features/training/utils/trainingStatus';
import { groupsStore } from '$features/personnel';
import { POLICY_ACTION_CATALOG } from '$lib/access/policyEvaluator';
import { rejectedRequestMessage } from '$lib/stores/core';
import { toastStore } from '$lib/stores/toast.svelte';
import {
	buildGroupTree,
	createRosterReadModel,
	type PersonnelGroup,
	type RosterReadModelView
} from '$features/personnel/contracts';
import type { RankCatalogEntry } from '$features/personnel/contracts';
import type {
	TrainingPageAccess,
	TrainingAffordance,
	TrainingMatrixDisplay,
	TrainingMatrixViewMode,
	TrainingPagePreferences,
	TrainingPreferencesPatch
} from '../contracts';
import type { Personnel } from '$features/personnel/contracts';
import type { Group } from '$features/personnel/contracts';
import type { TrainingView, TrainingRecordSave } from '$features/training/training.types';
import type { TrainingBatchRecord } from '../contracts';
import { batchFailureMessage, recordTrainingCompletions } from '../personnelTrainingRequests';
import { matchesPersonnelSearch } from '../utils/personnelSearch';
import { trainingReadinessSource } from '../webSources.svelte';

const RECORD_PARAM = 'person';
const GROUP_PARAM = 'group';
const DEFAULT_MATRIX_DISPLAY: TrainingMatrixDisplay = {
	matrixColorAll: false,
	matrixCurrentMark: 'date',
	matrixNeedsActionOnly: false
};
const TRAINING_POLICY_RESOURCE = { kind: 'unscoped' } as const;
const TRAINING_CONFIGURATION_RESOURCE = { kind: 'organization' } as const;
type TrainingBatchCompletionRecord = TrainingBatchRecord & { status: 'completed' };
export type TrainingRemovalRequest = (
	orgId: string,
	resourceType: 'personnel_training',
	resourceId: string,
	description: string,
	resourceUrl: string,
	isCurrent: () => boolean
) => Promise<boolean>;

export interface TrainingPageData {
	orgId: string;
	orgName: string;
	/** The Training workspace has been applied to the stores in the current scope. */
	readonly workspaceReady: boolean;
	userPreferences?: { training?: TrainingPagePreferences };
	training?: {
		data?: {
			rankCatalog?: RankCatalogEntry[];
		};
	};
}

export class TrainingPageContext {
	readonly #data: TrainingPageData;
	readonly #org: TrainingPageAccess;
	readonly #submitRemovalRequest: TrainingRemovalRequest;
	readonly #savePreferences: (patch: TrainingPreferencesPatch) => void;
	#hydratedSelectionFingerprint: string | null = null;
	/** The Group in the saved preference, which only the viewer's own choices and a failed lookup change. */
	#savedGroupId = '';
	/** Set while the page rewrites its own `?group=`, so the half-updated URL is not read back over the choice. */
	#writingGroupParam = false;
	readonly #deletingViewIds = new SvelteSet<string>();
	#disposed = false;

	selectedGroupId = $state<string>('');
	selectedViewId = $state<string | null>(null);
	searchQuery = $state('');
	viewMode = $state<TrainingMatrixViewMode>('by-group');
	matrixDisplay = $state<TrainingMatrixDisplay>({ ...DEFAULT_MATRIX_DISPLAY });
	collapsedGroups = $state<SvelteSet<string>>(new SvelteSet());
	/** The matrix's visible row order: what the record sheet steps through. */
	rowOrder = $state.raw<string[]>([]);
	#recordOpener: HTMLElement | null = null;
	#steppedFrom: string | null = null;

	constructor(
		data: TrainingPageData,
		org: TrainingPageAccess,
		submitRemovalRequest: TrainingRemovalRequest,
		savePreferences: (patch: TrainingPreferencesPatch) => void
	) {
		this.#data = data;
		this.#org = org;
		this.#submitRemovalRequest = submitRemovalRequest;
		this.#savePreferences = savePreferences;
		this.applyUserPreferences(data.userPreferences);
	}

	get canManageConfig(): boolean {
		return this.trainingConfigureAffordance.visible;
	}

	get canViewTraining(): boolean {
		return this.trainingViewAffordance.allowed;
	}

	get canRecordTraining(): boolean {
		return this.trainingRecordAffordance.allowed;
	}

	get trainingViewAffordance(): TrainingAffordance {
		return this.#org.affordanceForFeatureAction(POLICY_ACTION_CATALOG.training.viewMatrix, TRAINING_POLICY_RESOURCE);
	}

	get trainingRecordAffordance(): TrainingAffordance {
		return this.#org.affordanceForFeatureAction(
			POLICY_ACTION_CATALOG.training.recordCompletions,
			TRAINING_POLICY_RESOURCE
		);
	}

	get trainingConfigureAffordance(): TrainingAffordance {
		return this.#org.affordanceForFeatureAction(
			POLICY_ACTION_CATALOG.training.configureRequirements,
			TRAINING_CONFIGURATION_RESOURCE
		);
	}

	get orgId(): string {
		return this.#data.orgId;
	}

	get orgUrlSegment(): string {
		return this.#org.orgUrlSegment ?? this.#data.orgId;
	}

	get orgName(): string {
		return this.#data.orgName;
	}

	get readinessGoalPercent(): number | null {
		return trainingReadinessSource.forOrganization(this.orgId).readinessGoalPercent;
	}

	get readinessAsOf(): string {
		return trainingReadinessSource.forOrganization(this.orgId).readinessAsOf;
	}

	get personnel(): Personnel[] {
		this.reconcileHydratedSelections();
		return this.trainingRosterView().flatPersonnel;
	}

	get groups(): Group[] {
		this.reconcileHydratedSelections();
		return groupsStore.orgId === this.orgId ? groupsStore.items : [];
	}

	get rankCatalog(): RankCatalogEntry[] {
		const rankCatalog = this.#data.training?.data?.rankCatalog;
		if (Array.isArray(rankCatalog)) return rankCatalog;
		return trainingRankCatalogStore.orgId === this.orgId ? trainingRankCatalogStore.items : [];
	}

	get savedViewIds(): Set<string> {
		this.reconcileHydratedSelections();
		return new SvelteSet(trainingViewsStore.items.map((view) => view.id));
	}

	get availableRoles(): string[] {
		return [...new SvelteSet(this.personnel.map((p) => p.clinicRole))].filter(Boolean).sort() as string[];
	}

	get basePersonnel(): Personnel[] {
		this.reconcileHydratedSelections();
		return this.trainingRosterView({ groupFilter: this.selectedGroupId || undefined }).flatPersonnel;
	}

	get filteredPersonnel(): Personnel[] {
		return this.basePersonnel
			.filter((person) => matchesPersonnelSearch(person, this.searchQuery))
			.sort((a, b) => {
				const lastNameDiff = a.lastName.localeCompare(b.lastName);
				if (lastNameDiff !== 0) return lastNameDiff;
				return a.firstName.localeCompare(b.firstName);
			});
	}

	get personnelByGroup(): PersonnelGroup[] {
		return this.trainingRosterView({ groupFilter: this.selectedGroupId || undefined }).personnelByGroup;
	}

	get groupFilterOptions(): Array<{ value: string; label: string }> {
		const rosterOptions = this.trainingRosterView().groupFilterOptions.map((option) => ({
			value: option.value,
			label: option.value ? option.label : 'Group: All'
		}));
		if (groupsStore.orgId !== this.orgId) {
			return rosterOptions;
		}

		const optionsByValue = new SvelteMap(rosterOptions.map((option) => [option.value, option]));
		const orderedOptions = [optionsByValue.get('') ?? { value: '', label: 'Group: All' }];

		for (const root of buildGroupTree(groupsStore.items).roots) {
			orderedOptions.push(optionsByValue.get(root.id) ?? { value: root.id, label: root.name });
			optionsByValue.delete(root.id);
		}

		optionsByValue.delete('');
		return [...orderedOptions, ...optionsByValue.values()];
	}

	get stats() {
		return getTrainingStats(this.filteredPersonnel, trainingTypesStore.active, personnelTrainingsStore.items);
	}

	toggleGroup(group: string): void {
		if (this.collapsedGroups.has(group)) {
			this.collapsedGroups.delete(group);
		} else {
			this.collapsedGroups.add(group);
		}
	}

	/** The `?person=` the page was opened on, even when it names nobody the viewer may see. */
	get recordPersonId(): string | null {
		return page.url.searchParams.get(RECORD_PARAM);
	}

	get workspaceReady(): boolean {
		return this.#data.workspaceReady;
	}

	get rosterReady(): boolean {
		return this.workspaceReady && rosterStore.orgId === this.orgId;
	}

	get recordPerson(): Personnel | null {
		const id = this.recordPersonId;
		if (!id || !this.canRecordTraining) return null;
		return this.personnel.find((person) => person.id === id) ?? null;
	}

	/** The Soldiers either side of the open record in the matrix's visible order. */
	get recordNeighbours(): { previous: Personnel | null; next: Personnel | null } {
		const at = this.rowOrder.indexOf(this.recordPersonId ?? '');
		if (at === -1) return { previous: null, next: null };
		const personnel = this.personnel;
		const inRow = (index: number) => personnel.find((person) => person.id === this.rowOrder[index]) ?? null;
		return { previous: inRow(at - 1), next: inRow(at + 1) };
	}

	handlePersonClick(person: Personnel, opener: HTMLElement | null = null): void {
		this.#recordOpener = opener;
		this.#steppedFrom = person.id;
		void goto(this.#recordTarget(person.id), {
			reset: false,
			state: { trainingRecord: true }
		});
	}

	stepRecord(direction: -1 | 1): void {
		const { previous, next } = this.recordNeighbours;
		const target = direction === -1 ? previous : next;
		if (!target) return;
		void goto(this.#recordTarget(target.id), {
			replace: true,
			reset: false,
			state: { ...page.state }
		});
	}

	/** Closes the sheet: back to the entry that opened it, or off the param when the page was loaded on it. */
	closeRecord(): void {
		if (page.state.trainingRecord) history.back();
		else this.dropRecordParam();
	}

	dropRecordParam(): void {
		void goto(this.#recordTarget(null), { replace: true, reset: false });
	}

	/** Puts focus back on the name (or cell) that opened the record, or on the open Soldier's name if that scrolled away. */
	async restoreRecordFocus(): Promise<void> {
		await tick();
		const opener = this.#recordOpener;
		const stepped = this.#steppedFrom;
		this.#recordOpener = null;
		this.#steppedFrom = null;
		if (opener?.isConnected) opener.focus();
		else if (stepped) document.querySelector<HTMLElement>(`[data-person-opener="${CSS.escape(stepped)}"]`)?.focus();
	}

	#recordTarget(personId: string | null) {
		const params = new SvelteURLSearchParams(page.url.search);
		if (personId) params.set(RECORD_PARAM, personId);
		else params.delete(RECORD_PARAM);
		const query = params.toString();
		return resolve(`${page.url.pathname}${query ? `?${query}` : ''}` as '/');
	}

	setSelectedGroupId(groupId: string): void {
		this.selectedGroupId = this.isValidGroupId(groupId) ? groupId : '';
		this.#savedGroupId = this.selectedGroupId;
		this.#savePreferences({
			training: {
				selectedGroupId: this.selectedGroupId || null
			}
		});
		this.#writeGroupParam(this.selectedGroupId);
	}

	/**
	 * Keeps `?group=` and the Group filter in step; the URL wins. Opened without it, the saved Group is written into the
	 * URL; opened on a Group that is not there, the filter shows all Groups and the param is dropped. Runs once the Groups have loaded.
	 */
	syncGroupParam(): void {
		// Read before any early return, so the effect calling this keeps following the URL and the Groups.
		const param = page.url.searchParams.get(GROUP_PARAM);
		const groupsReady = groupsStore.orgId === this.orgId && this.rosterReady;
		if (this.#disposed || this.#writingGroupParam || !groupsReady) return;
		const selected = untrack(() => this.selectedGroupId);
		if (param === null) {
			if (selected) this.#writeGroupParam(selected);
		} else if (!this.isValidGroupId(param)) {
			this.selectedGroupId = '';
			this.#writeGroupParam('');
		} else if (param !== selected) {
			this.selectedGroupId = param;
		}
	}

	#writeGroupParam(groupId: string): void {
		if ((page.url.searchParams.get(GROUP_PARAM) ?? '') === groupId) return;
		const params = new SvelteURLSearchParams(page.url.search);
		if (groupId) params.set(GROUP_PARAM, groupId);
		else params.delete(GROUP_PARAM);
		const query = params.toString();
		void this.#replaceUrl(resolve(`${page.url.pathname}${query ? `?${query}` : ''}` as '/'));
	}

	async #replaceUrl(target: string): Promise<void> {
		this.#writingGroupParam = true;
		try {
			await goto(target, { replace: true, reset: false, state: { ...page.state } });
		} finally {
			this.#writingGroupParam = false;
		}
	}

	setSelectedViewId(viewId: string | null): void {
		this.selectedViewId = viewId && this.savedViewIds.has(viewId) ? viewId : null;
		this.#savePreferences({
			training: {
				selectedViewId: this.selectedViewId
			}
		});
	}

	setViewMode(viewMode: TrainingMatrixViewMode): void {
		this.viewMode = viewMode;
		this.#savePreferences({
			training: {
				matrixViewMode: viewMode
			}
		});
	}

	setMatrixDisplay(patch: Partial<TrainingMatrixDisplay>): void {
		this.matrixDisplay = { ...this.matrixDisplay, ...patch };
		this.#savePreferences({ training: patch });
	}

	dispose(): void {
		this.#disposed = true;
	}

	#isCurrentWorkspace(): boolean {
		return !this.#disposed && personnelTrainingsStore.orgId === this.orgId;
	}

	/** False once the viewer has left this Organization's Training workspace. */
	get workspaceIsCurrent(): boolean {
		return this.#isCurrentWorkspace();
	}

	/** Everyone in the Group, its sub-Groups included. */
	personnelIdsInGroup(groupId: string): ReadonlySet<string> {
		return new SvelteSet(this.trainingRosterView({ groupFilter: groupId }).flatPersonnel.map((person) => person.id));
	}

	#isCurrentViewsWorkspace(): boolean {
		return !this.#disposed && trainingViewsStore.orgId === this.orgId;
	}

	/** Saves a view and applies it to the matrix. `'stale'` means the user left, so nothing was written. */
	async saveView(draft: { id: string | null; name: string; columnIds: string[] }): Promise<TrainingView | 'stale'> {
		if (!this.#isCurrentViewsWorkspace()) return 'stale';
		const { name, columnIds } = draft;
		let saved: TrainingView | null;
		if (draft.id === null) {
			saved = await trainingViewsStore.add({ name, columnIds, createdBy: '', createdAt: '', updatedAt: '' });
		} else {
			const updated = await trainingViewsStore.updateOrThrow(draft.id, { name, columnIds });
			saved = updated ? (trainingViewsStore.getById(draft.id) ?? null) : null;
		}
		if (!this.#isCurrentViewsWorkspace()) return 'stale';
		if (!saved) throw new Error('Failed to save view.');
		this.setSelectedViewId(saved.id);
		return saved;
	}

	async deleteView(id: string): Promise<'deleted' | 'failed' | 'unconfirmed' | 'stale'> {
		if (!this.#isCurrentViewsWorkspace()) return 'stale';
		this.#deletingViewIds.add(id);
		let result: Awaited<ReturnType<typeof trainingViewsStore.remove>>;
		try {
			result = await trainingViewsStore.remove(id);
		} finally {
			this.#deletingViewIds.delete(id);
		}
		if (!this.#isCurrentViewsWorkspace()) return 'stale';
		if (result === 'not-saved') return 'failed';
		if (result === 'unconfirmed') return 'unconfirmed';
		if (this.selectedViewId === id) this.setSelectedViewId(null);
		return 'deleted';
	}

	async handleSaveTraining(data: TrainingRecordSave): Promise<void> {
		const saved = personnelTrainingsStore.getByPersonnelAndType(data.personnelId, data.trainingTypeId);
		// The server keeps the saved certificate, so the row shows it while the save is in flight.
		await personnelTrainingsStore.add({ ...data, certificateUrl: saved?.certificateUrl ?? null });
	}

	async handleSaveTrainingBatch(records: TrainingBatchCompletionRecord[]): Promise<void> {
		if (!this.#isCurrentWorkspace()) return;
		try {
			const result = await recordTrainingCompletions(this.orgId, records);
			if (!this.#isCurrentWorkspace()) return;
			personnelTrainingsStore.addBatchResults(result.inserted, result.updated);
			if (result.errors.length > 0) throw new Error(batchFailureMessage(records, result.errors, this.personnel));
		} catch (error) {
			if (this.#isCurrentWorkspace()) throw error;
		}
	}

	/** Resolves false when the removal was not confirmed, so the sheet keeps the record's editor and its draft. */
	async handleRemoveTraining(id: string, isCurrentEditor: () => boolean = () => true): Promise<boolean> {
		const isCurrent = () => this.#isCurrentWorkspace() && isCurrentEditor();
		if (!isCurrent()) return false;
		const training = personnelTrainingsStore.getById(id);
		const result = await personnelTrainingsStore.remove(id);
		if (!isCurrent()) return false;
		if (result === 'not-saved') throw new Error('Could not remove training record. Try again.');
		if (result === 'unconfirmed') {
			toastStore.unconfirmed("We couldn't confirm the training record was removed. Reload to see whether it was.");
			return false;
		}
		if (result === 'approval_required' && training) {
			const person = this.personnel.find((p) => p.id === training.personnelId);
			const type = trainingTypesStore.items.find((t) => t.id === training.trainingTypeId);
			const desc = `${type?.name ?? 'Training'} record for ${person ? `${person.rank} ${person.lastName}` : 'unknown'}`;
			const submitted = await this.#submitRemovalRequest(
				this.orgId,
				'personnel_training',
				id,
				desc,
				`/org/${this.orgId}/training`,
				isCurrent
			);
			if (!isCurrent()) return false;
			if (!submitted) throw new Error('Could not submit removal request. Try again.');
		}
		return true;
	}

	/** Resolves false when the change was not saved; the error toast is already shown. */
	async handleToggleExempt(typeId: string, personId: string, exempt: boolean): Promise<boolean> {
		const type = trainingTypesStore.items.find((t) => t.id === typeId);
		if (!type) return false;
		const currentIds = type.exemptPersonnelIds;
		const updatedIds = exempt ? [...currentIds, personId] : currentIds.filter((id) => id !== personId);
		try {
			await trainingTypesStore.updateOrThrow(typeId, { exemptPersonnelIds: updatedIds });
			return true;
		} catch (error) {
			if (!this.#isCurrentWorkspace()) return false;
			const fallback = exempt ? 'Failed to mark exempt. Try again.' : 'Failed to remove exemption. Try again.';
			toastStore.error(rejectedRequestMessage(error, fallback));
			return false;
		}
	}

	private applyUserPreferences(preferences?: { training?: TrainingPagePreferences }): void {
		const trainingPrefs = preferences?.training;
		const selectedGroupId = trainingPrefs?.selectedGroupId ?? null;
		const selectedViewId = trainingPrefs?.selectedViewId ?? null;
		const groupsLoaded = this.workspaceReady && groupsStore.orgId === this.orgId;
		const rosterLoaded = this.workspaceReady && rosterStore.orgId === this.orgId;
		const viewsLoaded = this.workspaceReady && trainingViewsStore.orgId === this.orgId;

		this.#savedGroupId = selectedGroupId ?? '';
		const groupsReady = groupsLoaded && rosterLoaded;
		// A Group in the URL is the filter, ahead of the saved one. It is taken only once it checks out: an unchecked
		// one would be cleared later from inside a reactive read, which Svelte rejects. syncGroupParam applies it then.
		const urlGroupId = page.url.searchParams.get(GROUP_PARAM);
		if (urlGroupId) this.selectedGroupId = groupsReady && this.isValidGroupId(urlGroupId) ? urlGroupId : '';
		else
			this.selectedGroupId =
				selectedGroupId && (!groupsReady || this.isValidGroupId(selectedGroupId)) ? selectedGroupId : '';
		this.selectedViewId =
			selectedViewId && (!viewsLoaded || this.savedViewIds.has(selectedViewId)) ? selectedViewId : null;
		this.viewMode = trainingPrefs?.matrixViewMode ?? 'by-group';
		this.matrixDisplay = {
			matrixColorAll: trainingPrefs?.matrixColorAll ?? DEFAULT_MATRIX_DISPLAY.matrixColorAll,
			matrixCurrentMark: trainingPrefs?.matrixCurrentMark ?? DEFAULT_MATRIX_DISPLAY.matrixCurrentMark,
			matrixNeedsActionOnly: trainingPrefs?.matrixNeedsActionOnly ?? DEFAULT_MATRIX_DISPLAY.matrixNeedsActionOnly
		};
	}

	private reconcileHydratedSelections(): void {
		const fingerprint = this.getHydratedSelectionFingerprint();
		if (this.#hydratedSelectionFingerprint === fingerprint) {
			return;
		}

		const groupsLoaded = this.workspaceReady && groupsStore.orgId === this.orgId;
		const rosterLoaded = this.workspaceReady && rosterStore.orgId === this.orgId;
		const viewsLoaded = this.workspaceReady && trainingViewsStore.orgId === this.orgId;

		const patch: NonNullable<TrainingPreferencesPatch['training']> = {};

		if (groupsLoaded && rosterLoaded && this.selectedGroupId && !this.isValidGroupId(this.selectedGroupId)) {
			if (this.selectedGroupId === this.#savedGroupId) {
				this.#savedGroupId = '';
				patch.selectedGroupId = null;
			}
			this.selectedGroupId = '';
		}

		if (
			viewsLoaded &&
			this.selectedViewId &&
			!this.#deletingViewIds.has(this.selectedViewId) &&
			!trainingViewsStore.items.some((view) => view.id === this.selectedViewId)
		) {
			this.selectedViewId = null;
			patch.selectedViewId = null;
		}

		if (Object.keys(patch).length > 0) {
			this.#savePreferences({ training: patch });
		}

		this.#hydratedSelectionFingerprint = this.getHydratedSelectionFingerprint();
	}

	private isValidGroupId(groupId: string | null): boolean {
		if (!groupId) return false;
		if (groupsStore.orgId === this.orgId && buildGroupTree(groupsStore.items).node(groupId)?.level === 0) {
			return true;
		}
		return this.groupFilterOptions.some((option) => option.value === groupId);
	}

	private getHydratedSelectionFingerprint(): string {
		const groupIds =
			this.workspaceReady && groupsStore.orgId === this.orgId
				? groupsStore.items.map((group) => group.id).join(',')
				: 'pending';
		const groupFilterValues =
			this.workspaceReady && rosterStore.orgId === this.orgId
				? this.groupFilterOptions.map((option) => option.value).join(',')
				: 'pending';
		const viewIds =
			this.workspaceReady && trainingViewsStore.orgId === this.orgId
				? trainingViewsStore.items.map((view) => view.id).join(',')
				: 'pending';

		return [this.orgId, this.selectedGroupId, this.selectedViewId, groupIds, groupFilterValues, viewIds].join('|');
	}

	private trainingRosterView(options: { groupFilter?: string } = {}): RosterReadModelView {
		if (rosterStore.orgId !== this.orgId) {
			return createRosterReadModel({
				personnel: [],
				groups: [],
				pinnedGroupIds: [],
				fallbackGroupName: this.orgName
			}).scoped(this.#org.scopeSet, { status: 'active', ...options });
		}

		return rosterStore
			.readModel({ fallbackGroupName: this.orgName })
			.scoped(this.#org.scopeSet, { status: 'active', ...options });
	}
}
