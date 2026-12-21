import { invalidate } from '$app/navigation';
import { page } from '$app/state';
import type { Group, Personnel } from '$features/personnel/contracts';
import type { AvailabilityEntry } from '$features/calendar/contracts';
import { buildAvailabilityTracks } from '$features/calendar/utils/availabilityTracks';
import type { AvailabilityChange } from '$features/calendar/utils/availabilityMutation';
import { saveAvailabilityChange } from '$features/calendar/availabilitySave';
import type { RereadResult } from '$features/calendar/contexts/CalendarRangeCoordinator.svelte';
import type { SaveOutcome } from '$lib/stores/core';
import { toastStore } from '$lib/stores/toast.svelte';
import { formatDate, formatToday, parseDate } from '$lib/utils/dates';
import { availabilityStore } from '$features/calendar/stores/availability.svelte';
import { calendarStore } from '$features/calendar/stores/calendar.svelte';
import { statusTypesStore } from '$features/calendar/stores/statusTypes.svelte';
import { groupsStore, pinnedGroupsStore } from '$features/personnel';
import {
	buildGroupTree,
	createRosterReadModel,
	nestRosterBands,
	soleLeafGroup,
	type GroupTree,
	type NestedRosterBand
} from '$features/personnel/contracts';
import { showSubGroups } from '$lib/stores/showSubGroups.svelte';
import { POLICY_ACTION_CATALOG, type PolicyResource } from '$lib/access/policyEvaluator';
import { groupsInScope } from '$lib/access/scopeSetAccess';
import {
	initialCalendarView,
	type CalendarCoverage,
	type CalendarViewMode
} from '$features/calendar/utils/calendarRange';
import { dayWindow } from '$lib/utils/dayNumber';
import { historyBack } from '$lib/utils/historyBack';
import { writeAddress } from '$lib/utils/addressWriter';
import { indexByPersonId } from '$features/calendar/utils/calendarIndexes';
import type { CapabilityLevel, AdvisoryGroupScope } from '$lib/access/memberAccessShape';
import type { FeatureLanePolicyAction, PolicyDecision } from '$lib/access/policyEvaluator';
import type { CalendarWorkspaceData } from '$features/calendar/calendar.types';
import { evaluateUpcomingLosses, type UpcomingLossRecord } from '$features/personnel/contracts';
import type { FeatureKey } from '$lib/access/featureSwitches';
import { DEFAULT_LOSS_WARNING_WINDOW_DAYS } from '$features/organization/contracts';

const CALENDAR_WORKSPACE_RESOURCE: PolicyResource = { kind: 'unscoped' };

export interface CalendarRosterFilterOption {
	value: string;
	label: string;
	count?: number;
}

export type RosterEmpty = 'no-personnel' | 'no-matches';

export type CalendarPopover =
	| {
			readonly kind: 'quick-add';
			readonly person: Personnel;
			readonly startDate: string;
			readonly endDate: string;
			readonly anchor: HTMLElement;
	  }
	| { readonly kind: 'entry'; readonly person: Personnel; readonly entryId: string; readonly anchor: HTMLElement }
	| {
			readonly kind: 'overflow';
			readonly person: Personnel;
			readonly entryIds: readonly string[];
			readonly anchor: HTMLElement;
	  }
	| { readonly kind: 'duty'; readonly typeId: string; readonly date: Date; readonly anchor: HTMLElement };

export type AvailabilityEditorRequest =
	| { readonly kind: 'create'; readonly person: Personnel; readonly startDate: string; readonly endDate: string }
	| { readonly kind: 'edit'; readonly person: Personnel; readonly entry: AvailabilityEntry }
	| { readonly kind: 'pick'; readonly date: string; readonly people: readonly [Personnel, ...Personnel[]] };

export interface TodayAvailability {
	readonly date: Date;
	readonly available: number;
	readonly total: number;
}

export interface CalendarDisplayPreferences {
	showStatusText: boolean;
	showPersonnelRoles: boolean;
	highlightOnboarding: boolean;
	showDaysLane: boolean;
	showEventLanes: boolean;
	showAssignmentLanes: boolean;
	groupFilter: string | null;
	lastStatusTypeId: string | null;
	viewMode: CalendarViewMode | null;
}

export interface CalendarPageAccess {
	readonly userId: string | null;
	readonly role: 'owner' | 'admin' | 'member';
	readonly capabilityMap: { readonly calendar: CapabilityLevel };
	readonly scopeSet: AdvisoryGroupScope;
	readonly affordanceForFeatureAction: (
		action: FeatureLanePolicyAction,
		resource?: PolicyResource
	) => { readonly allowed: boolean; readonly reason: PolicyDecision['reasonCode'] };
}

export interface CalendarPageData {
	orgId: string;
	orgName?: string;
	userId?: string | null;
	personnel?: Personnel[];
	allPersonnel?: Personnel[];
	calendar?: {
		data?: CalendarWorkspaceData;
	};
	activeOnboardingPersonnelIds?: string[];
	disabledFeatures?: readonly FeatureKey[];
	holds?: (coverage: CalendarCoverage) => boolean;
	reread: (coverage: CalendarCoverage) => Promise<RereadResult>;
	[key: string]: unknown;
}

export class CalendarPageContext {
	readonly #getData: () => CalendarPageData;
	get #data(): CalendarPageData {
		return this.#getData();
	}

	readonly #org: CalendarPageAccess;
	readonly #savePreferences: (patch: Partial<CalendarDisplayPreferences>) => void;

	#calendarAccessKey(): string {
		return JSON.stringify([this.#org.userId, this.#org.role, this.#org.capabilityMap.calendar, this.#org.scopeSet]);
	}

	popover = $state.raw<CalendarPopover | null>(null);
	#request = $state.raw<AvailabilityEditorRequest | null>(null);
	/** The history entry that opens the editor is being written, so it is not yet showing in `page.state`. */
	#openingEntry = $state(false);
	assignmentDate = $state<Date | null>(null);
	savingAvailability = $state(false);

	readonly #openingView: CalendarViewMode = initialCalendarView();
	#chosenView = $state<CalendarViewMode | null>(null);

	showStatusText = $state(false);
	showPersonnelRoles = $state(false);
	highlightOnboarding = $state(true);
	showDaysLane = $state(true);
	showEventLanes = $state(true);
	showAssignmentLanes = $state(true);
	#groupFilter = $state<string | null>(null);
	#lastStatusTypeId = $state<string | null>(null);
	calendarPersonnelSearch = $state('');
	todayPresses = $state(0);

	/** The open editor. Browser Back leaves it for the editor to close, because it may hold work that is not saved. */
	get editor(): AvailabilityEditorRequest | null {
		return this.#request;
	}

	/** Whether the history entry that opened the editor is the one showing, or is still being written. */
	get editorEntryHeld(): boolean {
		return this.#openingEntry || !!page.state.calendarEditor;
	}

	get chosenView(): CalendarViewMode | null {
		return this.#chosenView;
	}

	readonly viewMode: CalendarViewMode = $derived(this.#chosenView ?? this.#openingView);

	get #workspaceData() {
		return this.#data.calendar?.data;
	}

	get calendarPersonnel(): Personnel[] {
		return (
			this.#workspaceData?.allPersonnel ??
			this.#workspaceData?.personnel ??
			this.#data.allPersonnel ??
			this.#data.personnel ??
			[]
		);
	}

	get activeOnboardingPersonnelIds(): string[] {
		return this.#workspaceData?.activeOnboardingPersonnelIds ?? this.#data.activeOnboardingPersonnelIds ?? [];
	}

	get canManageConfig(): boolean {
		return this.#org.affordanceForFeatureAction(POLICY_ACTION_CATALOG.calendar.configureStatusTypes).allowed;
	}

	get canConfigureAssignmentTypes(): boolean {
		return this.#org.affordanceForFeatureAction(POLICY_ACTION_CATALOG.calendar.configureAssignmentTypes).allowed;
	}

	get showEvents(): boolean {
		return !this.#getData().disabledFeatures?.includes('eventsAndTaskings');
	}

	get canViewCalendar(): boolean {
		return this.#org.affordanceForFeatureAction(
			POLICY_ACTION_CATALOG.calendar.viewAvailability,
			CALENDAR_WORKSPACE_RESOURCE
		).allowed;
	}

	get canManageAvailability(): boolean {
		return this.#org.affordanceForFeatureAction(
			POLICY_ACTION_CATALOG.calendar.manageAvailability,
			CALENDAR_WORKSPACE_RESOURCE
		).allowed;
	}

	get canReadDa6(): boolean {
		return this.#org.affordanceForFeatureAction(POLICY_ACTION_CATALOG.calendar.viewAvailability, {
			kind: 'organization'
		}).allowed;
	}

	get canManageAssignments(): boolean {
		return this.#org.affordanceForFeatureAction(
			POLICY_ACTION_CATALOG.calendar.manageAssignments,
			CALENDAR_WORKSPACE_RESOURCE
		).allowed;
	}

	get canAddTaskings(): boolean {
		return this.#org.affordanceForFeatureAction(POLICY_ACTION_CATALOG.calendar.manageTaskings, { kind: 'unscoped' })
			.allowed;
	}

	canManageTasking(responsibility: { kind: 'group'; groupId: string } | { kind: 'organization' }): boolean {
		return this.#org.affordanceForFeatureAction(POLICY_ACTION_CATALOG.calendar.manageTaskings, responsibility).allowed;
	}

	get seesRosterCounts(): boolean {
		return this.canManageAssignments && this.#org.scopeSet.kind === 'organization';
	}

	readonly #calendarRoster = $derived(
		createRosterReadModel({
			personnel: this.calendarPersonnel,
			groups: groupsStore.items,
			pinnedGroupIds: pinnedGroupsStore.list,
			fallbackGroupName: this.#data.orgName ?? ''
		})
	);
	readonly #scopedRoster = $derived.by(() => this.#calendarRoster.scoped(this.#org.scopeSet, { status: 'active' }));

	readonly personnelByGroup = $derived(this.#calendarRoster.full({ status: 'active' }).personnelByGroup);

	get scopedPBG() {
		return this.#scopedRoster.personnelByGroup;
	}

	get allPersonnelFlat(): Personnel[] {
		return this.#scopedRoster.flatPersonnel;
	}

	get scopedGroups(): Group[] {
		return groupsInScope(groupsStore.items, this.#org.scopeSet);
	}

	get groupFilterOptions(): CalendarRosterFilterOption[] {
		return this.#scopedRoster.groupFilterOptions;
	}

	readonly calendarGroupFilter: string = $derived(
		this.#groupFilter !== null && this.groupFilterOptions.some((option) => option.value === this.#groupFilter)
			? this.#groupFilter
			: ''
	);

	readonly defaultStatusTypeId: string = $derived(
		statusTypesStore.active.find((status) => status.id === this.#lastStatusTypeId)?.id ??
			statusTypesStore.active[0]?.id ??
			''
	);

	readonly groupTree: GroupTree = $derived.by(() =>
		buildGroupTree(groupsStore.items, { pinnedIds: this.canPinGroups ? pinnedGroupsStore.list : [] })
	);

	get showGroupHeaders(): boolean {
		return soleLeafGroup(this.groupTree, this.canPinGroups) === null;
	}

	readonly #filteredSections = $derived.by(
		() =>
			this.#calendarRoster.scoped(this.#org.scopeSet, {
				status: 'active',
				groupFilter: this.calendarGroupFilter,
				search: this.calendarPersonnelSearch
			}).personnelByGroup
	);

	readonly filteredPBG: NestedRosterBand[] = $derived(
		nestRosterBands(this.groupTree, this.#filteredSections, showSubGroups.current)
	);

	readonly rosterEmpty: RosterEmpty | null = $derived(
		this.filteredPBG.some((band) => band.personnel.length > 0)
			? null
			: this.allPersonnelFlat.length > 0
				? 'no-matches'
				: 'no-personnel'
	);

	get exportPBG(): NestedRosterBand[] {
		return nestRosterBands(this.groupTree, this.#filteredSections);
	}

	readonly availabilityTracks = $derived(buildAvailabilityTracks(availabilityStore.items, statusTypesStore.items));

	readonly #today: string;

	readonly upcomingLossMap: ReadonlyMap<string, UpcomingLossRecord> = $derived.by(() => {
		const windowDays = this.#workspaceData?.lossWarningWindowDays;
		const losses =
			windowDays === null || this.#getData().disabledFeatures?.includes('lossesAndAwards')
				? []
				: evaluateUpcomingLosses(this.calendarPersonnel, windowDays ?? DEFAULT_LOSS_WARNING_WINDOW_DAYS, this.#today);
		return indexByPersonId(losses);
	});

	readonly todayAvailability: TodayAvailability | null = $derived.by(() => {
		const today = { rangeStart: this.#today, rangeEnd: this.#today };
		if (!this.#data.holds?.({ availability: today })) return null;
		const people = this.allPersonnelFlat;
		const [out = 0] = this.availabilityTracks.outCounts(
			people.map((person) => person.id),
			dayWindow(this.#today, 1)
		);
		return { date: parseDate(this.#today), available: people.length - out, total: people.length };
	});

	get lossWarningsUnavailable(): boolean {
		return this.#workspaceData?.lossWarningWindowDays === null;
	}

	constructor(
		getData: CalendarPageData | (() => CalendarPageData),
		org: CalendarPageAccess,
		savePreferences: (patch: Partial<CalendarDisplayPreferences>) => void,
		today?: string
	) {
		this.#getData = typeof getData === 'function' ? getData : () => getData;
		this.#org = org;
		this.#savePreferences = savePreferences;

		this.#today = today ?? formatToday();
	}

	syncUserPreferences(preferences: CalendarDisplayPreferences): void {
		this.showStatusText = preferences.showStatusText;
		this.showPersonnelRoles = preferences.showPersonnelRoles;
		this.highlightOnboarding = preferences.highlightOnboarding;
		this.showDaysLane = preferences.showDaysLane;
		this.showEventLanes = preferences.showEventLanes;
		this.showAssignmentLanes = preferences.showAssignmentLanes;
		this.#groupFilter = preferences.groupFilter;
		this.#lastStatusTypeId = preferences.lastStatusTypeId;
		this.#chosenView = preferences.viewMode;
	}

	setViewMode(view: CalendarViewMode): void {
		if (view === this.#chosenView) return;
		this.#chosenView = view;
		this.#savePreferences({ viewMode: view });
	}

	navigateToMonth(date: Date): void {
		this.setViewMode('month');
		calendarStore.goToMonth(date.getFullYear(), date.getMonth());
	}

	toggleHighlightOnboarding(): void {
		this.highlightOnboarding = !this.highlightOnboarding;
		this.#savePreferences({ highlightOnboarding: this.highlightOnboarding });
	}

	toggleShowStatusText(): void {
		this.showStatusText = !this.showStatusText;
		this.#savePreferences({ showStatusText: this.showStatusText });
	}

	toggleShowPersonnelRoles(): void {
		this.showPersonnelRoles = !this.showPersonnelRoles;
		this.#savePreferences({ showPersonnelRoles: this.showPersonnelRoles });
	}

	toggleShowDaysLane(): void {
		this.showDaysLane = !this.showDaysLane;
		this.#savePreferences({ showDaysLane: this.showDaysLane });
	}

	toggleShowEventLanes(): void {
		this.showEventLanes = !this.showEventLanes;
		this.#savePreferences({ showEventLanes: this.showEventLanes });
	}

	toggleShowAssignmentLanes(): void {
		this.showAssignmentLanes = !this.showAssignmentLanes;
		this.#savePreferences({ showAssignmentLanes: this.showAssignmentLanes });
	}

	setCalendarGroupFilter(value: string): void {
		const groupFilter = value || null;
		if (groupFilter === this.#groupFilter) return;
		this.#groupFilter = groupFilter;
		this.#savePreferences({ groupFilter });
	}

	requestToday(): void {
		this.todayPresses += 1;
	}

	setCalendarPersonnelSearch(value: string): void {
		this.calendarPersonnelSearch = value;
	}

	get canPinGroups(): boolean {
		return this.#org.scopeSet.kind === 'organization';
	}

	handlePinToggle(groupId: string): void {
		void pinnedGroupsStore.toggle(groupId);
	}

	handleCellClick(person: Personnel, date: Date): void {
		const dateKey = formatDate(date);
		this.openEditor({ kind: 'create', person, startDate: dateKey, endDate: dateKey });
	}

	handlePersonClick(person: Personnel): void {
		this.openEditor({ kind: 'create', person, startDate: this.#today, endDate: this.#today });
	}

	openEditor(request: AvailabilityEditorRequest): void {
		if (request.kind !== 'pick' && !this.canManageAvailabilityFor(request.person)) return;
		this.popover = null;
		this.#request = request;
		if (page.state.calendarEditor) return;
		this.#openingEntry = true;
		void writeAddress({ push: true, state: { ...page.state, calendarEditor: true } }).finally(
			() => (this.#openingEntry = false)
		);
	}

	closeEditor(): void {
		if (!this.#request) return;
		const held = this.editorEntryHeld;
		this.#request = null;
		if (held) historyBack();
	}

	readonly #statusPickPeople = $derived.by(() => {
		const allowedInGroup: Record<string, boolean> = {};
		return this.allPersonnelFlat.filter((person) => {
			const groupId = person.groupId ?? '';
			return (allowedInGroup[groupId] ??= this.canManageAvailabilityFor(person));
		});
	});

	get canAddStatus(): boolean {
		return this.#statusPickPeople.length > 0;
	}

	openAddStatus(date: Date): void {
		const [first, ...rest] = this.#statusPickPeople;
		if (first) this.openEditor({ kind: 'pick', date: formatDate(date), people: [first, ...rest] });
	}

	openQuickAdd(person: Personnel, startDate: string, endDate: string, anchor: HTMLElement): void {
		if (!this.canManageAvailabilityFor(person)) return;
		this.popover = { kind: 'quick-add', person, startDate, endDate, anchor };
	}

	openEntry(person: Personnel, entryId: string, anchor: HTMLElement): void {
		const open = this.popover;
		if (open?.kind === 'entry' && open.entryId === entryId && open.anchor === anchor) return;
		this.popover = { kind: 'entry', person, entryId, anchor };
	}

	openOverflow(person: Personnel, entryIds: readonly string[], anchor: HTMLElement): void {
		this.popover = { kind: 'overflow', person, entryIds, anchor };
	}

	openDutyPicker(typeId: string, date: Date, anchor: HTMLElement): void {
		if (!this.canManageAssignments) return;
		this.popover = { kind: 'duty', typeId, date, anchor };
	}

	closePopover(): void {
		this.popover = null;
	}

	async saveAvailability(change: AvailabilityChange): Promise<SaveOutcome> {
		if (this.savingAvailability) {
			toastStore.error('Another change is still saving. Try again in a moment.');
			return 'busy';
		}
		this.savingAvailability = true;
		const { orgId, reread } = this.#data;
		const accessKey = this.#calendarAccessKey();
		const isCurrent = () => this.#data.orgId === orgId && this.#calendarAccessKey() === accessKey;
		const pathname = page.url.pathname;
		const undo = {
			isCurrent: () => isCurrent() && page.url.pathname === pathname,
			onUndone: () => void invalidate('app:calendar-data')
		};
		try {
			const outcome = await saveAvailabilityChange(change, { orgId, isCurrent, reread, undo });
			const statusTypeId = change.kind === 'create' ? change.record.statusTypeId : null;
			if (outcome === 'saved' && statusTypeId !== null && statusTypeId !== this.#lastStatusTypeId && isCurrent()) {
				this.#lastStatusTypeId = statusTypeId;
				this.#savePreferences({ lastStatusTypeId: statusTypeId });
			}
			return outcome;
		} finally {
			this.savingAvailability = false;
		}
	}

	handleDateClick(date: Date): void {
		this.assignmentDate = date;
	}

	closeAssignmentModal(): void {
		this.assignmentDate = null;
	}

	canManageAvailabilityFor(person: Personnel): boolean {
		const resource = policyResourceForPersonnel(person);
		return this.#org.affordanceForFeatureAction(POLICY_ACTION_CATALOG.calendar.manageAvailability, resource).allowed;
	}
}

function policyResourceForPersonnel(person: Personnel): PolicyResource {
	return person.groupId ? { kind: 'group', groupId: person.groupId } : { kind: 'organization' };
}
