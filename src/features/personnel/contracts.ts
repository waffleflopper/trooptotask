import type { ConfirmedChangesByTab } from '$lib/utils/laneSnapshot';
import type { LaneSnapshot } from '$lib/utils/laneSnapshot';
import type {
	CounselingRecordRow,
	PersonnelDocumentRow,
	FollowUpRow,
	LeaderNoteRow,
	CounselingCreate,
	DocumentCreate,
	FollowUpCreate,
	FollowUpPatch,
	LeaderNoteCreate,
	ActorStamp
} from './personnelArtifactPersistence';
import type { ClientAffordance } from '$lib/access/clientAccess';
import { dodIdInputSchema } from './dodId';
import type { FeatureLanePolicyAction, PolicyResource } from '$lib/access/policyEvaluator';

export type PersonnelAffordance = Pick<ClientAffordance, 'allowed'>;

export { personnelImportRecordsInputSchema } from './personnelImportRecords.contracts';
export type {
	PersonnelBatchMessage,
	PersonnelImportRecordsInput,
	PersonnelImportRecordsRecord,
	PersonnelImportRecordsChanges,
	PersonnelImportRecordsResult
} from './personnelImportRecords.contracts';

export interface PersonnelPageAccess {
	readonly orgUrlSegment?: string;
	readonly scopeSet: AdvisoryGroupScope;
	readonly affordanceForFeatureAction: (
		action: FeatureLanePolicyAction,
		resource?: PolicyResource
	) => PersonnelAffordance;
}

import type { FileCleanup, OrganizationFileUploadRegistration } from '$features/organization/contracts';
import { z } from 'zod';
import { isDateOnly } from '$lib/utils/dates';
import { DATE_ONLY_MESSAGE, uuidSchema } from '$lib/utils/inputSchemas';
import type { OrganizationAccessGrant, AdvisoryGroupScope, GroupCoverage } from '$lib/access/memberAccessShape';
import type { Group } from './group.types';
import type { Personnel, PersonnelLookup } from './personnel.types';
import type { LossCandidate } from './upcomingLoss';
import type { OrganizationRankCatalogEntry } from './rankCatalogContracts';
import { ROSTER_SIGNAL_BATCH_LIMIT } from './rosterSignals';

export type { Personnel, PersonnelLookup, PersonnelRequirementPerson } from './personnel.types';
export { PERSONNEL_SIGNALS_DEPENDENCY, ROSTER_SIGNAL_BATCH_LIMIT } from './rosterSignals';
export type {
	Known,
	OpenFollowUp,
	OpenFollowUpSignal,
	PersonSignalCore,
	RosterChip,
	RosterFilter,
	RosterSignalRead,
	RosterSignalSlices,
	RosterSignalSummary,
	RosterSourceQuery,
	RosterSourceRead,
	RosterStatusType,
	SignalAccess,
	SignalRow,
	SummaryState,
	TodayStatus
} from './rosterSignals';

export { ROSTER_PEEK_DAYS, ROSTER_PEEK_FOLLOW_UPS, ROSTER_PEEK_SECTIONS, isRosterPeekSection } from './rosterPeek';
export type { RosterPeekRead, RosterPeekSection, RosterPeekValues } from './rosterPeek';

export const PERSONNEL_LAST_NAME_REQUIRED_MESSAGE = 'Last name is required';
export const GROUP_NAME_EXISTS_MESSAGE = 'A Group with that name already exists.';
export const GROUP_UNAVAILABLE_MESSAGE = 'That Group is no longer available.';
export const GROUP_ORDER_CHANGED_MESSAGE = 'The Group order changed somewhere else. The list shows the saved order.';
export const GROUP_CHANGE_UNCONFIRMED_MESSAGE = "We couldn't confirm the Group change. Reload to see what saved.";
export const GROUP_PARENT_GONE_MESSAGE = 'The parent Group is no longer available. Choose another.';
export const PERSONNEL_FIRST_NAME_REQUIRED_MESSAGE = 'First name is required';

export type { Group } from './group.types';

export interface PersonnelRosterReader {
	list(options?: { status?: 'active' | 'archived' | 'all'; order?: 'archived-newest' }): Promise<Personnel[]>;
	countArchived(): Promise<number>;
	findOldestArchivedAt(): Promise<string | null>;
	listLossCandidates(): Promise<LossCandidate[]>;
}

export interface PersonnelLifecycleReference {
	rank: string;
	firstName: string;
	lastName: string;
	groupId: string | null;
	archivedAt: string | null;
}

export interface PersonnelDateCandidate {
	id: string;
	rank: string;
	firstName: string;
	lastName: string;
	groupId: string | null;
	ets: string | null;
	deros: string | null;
}

export interface PersonnelEditableFields {
	rank: string;
	lastName: string;
	firstName: string;
	mos: string;
	clinicRole: string;
	ets: string | null;
	deros: string | null;
	groupId: string | null;
}

export type PersonnelInsert = Pick<PersonnelEditableFields, 'rank' | 'lastName' | 'firstName' | 'clinicRole'> &
	Partial<Pick<PersonnelEditableFields, 'mos' | 'ets' | 'deros' | 'groupId'>> & { slug: string };

export const PERSONNEL_FIELD_BATCH_LIMIT = 1000;
export const PERSONNEL_ARCHIVE_BATCH_LIMIT = 1000;

export type PersonnelFieldChange =
	| { field: 'rank'; value: string }
	| { field: 'mos'; value: string }
	| { field: 'clinicRole'; value: string }
	| { field: 'ets'; value: string };

export type PersonnelBulkField = PersonnelFieldChange['field'];

export interface PersonnelFieldBulkResult {
	field: PersonnelBulkField;
	value: string;
	updatedIds: string[];
	refusedIds: string[];
	unavailableIds: string[];
}

export interface PersonnelGroupMove {
	id: string;
	/** The Group the Person is expected to be in now. `null` is Unassigned. */
	fromGroupId: string | null;
	toGroupId: string | null;
}

export interface PersonnelRecordPersistence {
	findBySlug(slug: string): Promise<Personnel | null>;
	findById(id: string): Promise<Personnel | null>;
	findWriteReference(id: string): Promise<PersonnelLifecycleReference | null>;
	findGroupReference(id: string): Promise<{ groupId: string | null } | null>;
	listArchiveCandidates(ids: string[]): Promise<Array<PersonnelLifecycleReference & { id: string }>>;
	listImportSlugs(): Promise<Array<{ slug: string | null }>>;
	listSlugCandidates(prefix: string): Promise<Array<{ id: string; slug: string | null }>>;
	listBackfillCandidates(): Promise<PersonnelDateCandidate[]>;
	listRankReferences(): Promise<Array<{ rank?: string | null }>>;
	findDisplayNamesByIds(ids: string[]): Promise<Map<string, string>>;
	create(input: PersonnelInsert): Promise<Personnel>;
	createMany(inputs: PersonnelInsert[]): Promise<Personnel[]>;
	updateEditable(
		id: string,
		patch: Partial<PersonnelEditableFields> & { slug?: string },
		options?: { onlyActive: true }
	): Promise<Personnel | null>;
	updateDates(id: string, patch: { ets?: string; deros?: string }): Promise<Personnel>;
	/** Moves everyone or no one. Answers the ids moved: active People still in the Group they were expected to be in. */
	moveToGroup(moves: readonly PersonnelGroupMove[]): Promise<string[]>;
	setEditableField(ids: readonly string[], change: PersonnelFieldChange): Promise<string[]>;
	delete(id: string): Promise<void>;
}

export interface GroupPersistence {
	listCatalog(): Promise<Group[]>;
	findReference(id: string): Promise<{ id: string } | null>;
	create(input: { name: string; sortOrder?: number; parentId?: string | null }): Promise<Group>;
	rename(id: string, name: string): Promise<Group>;
	setOrder(ids: readonly string[], expectedIds: readonly string[], parentId?: string | null): Promise<void>;
	move(id: string, parentId: string | null): Promise<Group>;
	countActiveMembers(): Promise<Map<string, number>>;
	countArchivedMembers(groupIds: readonly string[]): Promise<number>;
	deleteWithReassignment(id: string, targetId: string | null): Promise<number>;
}

export interface PersonnelDeletionReferences {
	taskingTitles: string[];
	hiddenTaskings: number;
}

export interface PersonnelDeletionReferencesPort {
	find(target: { personnelId: string } | { groupId: string }): Promise<PersonnelDeletionReferences>;
}

export function deletionBlockedMessage(
	subject: string,
	holds: 'picked for' | 'responsible for',
	references: PersonnelDeletionReferences
): string | null {
	const { taskingTitles, hiddenTaskings } = references;
	const count = taskingTitles.length + hiddenTaskings;
	if (count === 0) return null;
	const items = taskingTitles.map((title) => `“${title}”`);
	if (hiddenTaskings > 0)
		items.push(`${hiddenTaskings} ${hiddenTaskings === 1 ? 'tasking' : 'taskings'} you cannot see`);
	const list = items.length === 1 ? items[0] : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
	const them = count === 1 ? 'that tasking' : 'those taskings';
	const next =
		holds === 'picked for'
			? `Remove them from ${them} before deleting.`
			: `Move ${them} to another Group or the unit before deleting.`;
	return `${subject} is ${holds} ${list}. ${next}`;
}

export interface PinnedGroupResult {
	id: string;
	groupId: string;
	sortOrder: number;
}

export interface SelfPinPersistence {
	listGroupIds(): Promise<string[]>;
	insert(input: { groupId: string; sortOrder?: number }): Promise<PinnedGroupResult>;
	remove(groupId: string): Promise<void>;
}

export interface PersonnelCalendarStatusSnapshot {
	id: string;
	name: string;
	color: string;
	textColor: string;
}

export interface PersonnelAvailabilityPeriod {
	statusTypeId: string;
	startDate: string;
	endDate: string;
	note?: string | null;
}

export type RosterViewMode = 'alphabetical' | 'by-group';

export {
	BUILT_IN_ARMY_RANK_OPTIONS,
	BUILT_IN_RANK_CATALOG,
	compareRankCodes,
	payGradePrecedence,
	resolveBuiltInRank
} from './rankCatalog';
export type { RankCatalogEntry, RankCategory, RankPayGrade, RankService, RankState } from './rankCatalog';
export { observedRankCodesForOptions, rankCodesForOptions } from './rankOptions';
export { comparePersonnelByCatalogRankThenName, comparePersonnelByRankThenName } from './personnelRank';
export type {
	OrganizationRankCatalogEntry,
	OrganizationRankCatalogReferenceSummary,
	OrganizationRankCatalogSource
} from './rankCatalogContracts';
export {
	RANK_ALREADY_EXISTS_MESSAGE,
	RANK_CODE_REQUIRED_MESSAGE,
	RANK_LABEL_REQUIRED_MESSAGE,
	RANK_TIE_BREAK_MAX,
	RANK_TIE_BREAK_MIN,
	RANK_TIE_BREAK_RANGE_MESSAGE,
	RANK_TIE_BREAK_WHOLE_NUMBER_MESSAGE
} from './rankCatalogContracts';

export interface SignInRosterPersonnelLookupRecord {
	id: string;
	rank: string | null;
	lastName: string | null;
	firstName: string | null;
	groupId: string | null;
	groupName: string | null;
}

export interface SignInRosterPersonnelLookupPort {
	findPersonnelForRosterSnapshot(
		orgId: string,
		scopeSet: GroupCoverage,
		personnelIds: string[]
	): Promise<SignInRosterPersonnelLookupRecord[]>;
}

export type PersonnelRosterActor = OrganizationAccessGrant;

export interface PersonnelAttributeState {
	from: string;
	archived: boolean;
	rank: string;
	mos: string;
	clinicRole: string;
	groupId: string | null;
}

export interface PersonnelAttributeTimeline {
	id: string;
	rank: string;
	lastName: string;
	firstName: string;
	states: [PersonnelAttributeState, ...PersonnelAttributeState[]];
}

export interface PersonnelCalendarRosterPort {
	listActive(actor: PersonnelRosterActor): Promise<Personnel[]>;
	listAttributeTimelines(
		actor: PersonnelRosterActor,
		span: { from: string; through: string }
	): Promise<PersonnelAttributeTimeline[]>;
	listAssigneeIds(actor: PersonnelRosterActor): Promise<string[]>;
	findGroupIds(actor: PersonnelRosterActor, personnelIds: string[]): Promise<Map<string, string | null>>;
}

export interface PersonnelOnboardingRosterPort {
	listRoster(actor: PersonnelRosterActor, status: 'active' | 'all'): Promise<Personnel[]>;
	findGroupIds(actor: PersonnelRosterActor, personnelIds: string[]): Promise<Map<string, string | null>>;
}

export interface PersonnelWriteSubject {
	groupId: string | null;
	rank: string;
	lastName: string;
}

export interface PersonnelTrainingRosterPort {
	listActiveForWorkspace(actor: PersonnelRosterActor): Promise<Personnel[]>;
	listActiveForReports(actor: PersonnelRosterActor): Promise<Personnel[]>;
	findWriteSubjects(actor: PersonnelRosterActor, personnelIds: string[]): Promise<Map<string, PersonnelWriteSubject>>;
}

export interface PersonnelRatingSchemeRosterPort {
	listActiveReferences(
		actor: Pick<PersonnelRosterActor, 'orgId' | 'role' | 'capabilityMap' | 'scopeSet'>
	): Promise<PersonnelLookup[]>;
	listArchivedRatedPersonIds(
		actor: Pick<PersonnelRosterActor, 'orgId' | 'role' | 'capabilityMap' | 'scopeSet'>
	): Promise<string[]>;
	findRatedPersonForWrite(actor: PersonnelRosterActor, personnelId: string): Promise<PersonnelWriteSubject | null>;
	findEvaluatorSubjects(
		actor: PersonnelRosterActor,
		personnelIds: string[]
	): Promise<Map<string, Pick<PersonnelWriteSubject, 'rank' | 'lastName'>>>;
}

export interface PersonnelAwardAcknowledgementPort {
	listAcknowledgedPersonnelIds(actor: PersonnelRosterActor): Promise<string[]>;
}

export interface PersonnelArtifactWriter {
	findCounseling(id: string): Promise<CounselingRecordRow | null>;
	createCounseling(input: CounselingCreate): Promise<CounselingRecordRow>;
	setCounselingArchive(id: string, archived: ActorStamp | null): Promise<CounselingRecordRow>;
	findDocument(id: string): Promise<PersonnelDocumentRow | null>;
	createDocument(input: DocumentCreate): Promise<PersonnelDocumentRow>;
	setDocumentArchive(id: string, archived: ActorStamp | null): Promise<PersonnelDocumentRow>;
	findFollowUp(id: string): Promise<FollowUpRow | null>;
	createFollowUp(input: FollowUpCreate): Promise<FollowUpRow>;
	patchFollowUp(id: string, input: FollowUpPatch): Promise<FollowUpRow>;
	deleteFollowUp(id: string): Promise<void>;
	findLeaderNote(id: string): Promise<LeaderNoteRow | null>;
	createLeaderNote(input: LeaderNoteCreate): Promise<LeaderNoteRow>;
	setLeaderNoteArchive(id: string, archived: ActorStamp | null): Promise<LeaderNoteRow>;
	setLeaderNoteText(id: string, text: string, updatedAt: string): Promise<LeaderNoteRow>;
	deleteLeaderNote(id: string): Promise<void>;
	sumActiveDocumentBytes(): Promise<number>;
	uploadFile(kind: 'counseling' | 'document', path: string, file: unknown): Promise<OrganizationFileUploadRegistration>;
	deleteArchivedFileArtifact(
		kind: 'counseling' | 'document',
		id: string,
		archivedAt: string | null
	): Promise<{ deleted: boolean; fileCleanup: FileCleanup } | null>;
	reconcileFileAttachment(kind: 'counseling' | 'document', path: string): Promise<string | null>;
}

export interface PersonnelArtifactWritePort {
	findCounselingPersonId(actor: PersonnelRosterActor, recordId: string): Promise<string | null>;
	forPerson(actor: PersonnelRosterActor, personnelId: string): Promise<PersonnelArtifactWriter>;
	createFollowUps(
		actor: PersonnelRosterActor,
		personnelIds: string[],
		entry: { title: string; notes: string; dueDate: string | null; createdBy: string; createdAt: string }
	): Promise<string[]>;
	createLeaderNotes(
		actor: PersonnelRosterActor,
		personnelIds: string[],
		entry: { author: string; text: string; createdAt: string }
	): Promise<string[]>;
}

export interface PersonnelLifecycleCommandPort {
	archive(personnelIds: readonly string[], archivedAt: string): Promise<void>;
	restore(personnelId: string): Promise<boolean>;
	approveArchiveRequest(requestId: string, personnelId: string, reviewedAt: string): Promise<void>;
}

export interface PersonnelGovernanceDeletionPort {
	deleteApprovedCounselingRecord(
		actor: PersonnelRosterActor,
		requestId: string,
		recordId: string,
		reviewedAt: string
	): Promise<{ fileCleanup: FileCleanup }>;
}

export const PERSONNEL_ORGANIZATION_EXPORT_TABLES = [
	'personnel_extended_info',
	'counseling_records',
	'leader_notes',
	'personnel_follow_ups',
	'personnel_documents'
] as const;

export type PersonnelOrganizationExportTable = (typeof PERSONNEL_ORGANIZATION_EXPORT_TABLES)[number];

export function isPersonnelOrganizationExportTable(table: string): table is PersonnelOrganizationExportTable {
	return (PERSONNEL_ORGANIZATION_EXPORT_TABLES as readonly string[]).includes(table);
}

export interface PersonnelOrganizationExportPort {
	listRows(actor: PersonnelRosterActor, table: PersonnelOrganizationExportTable): Promise<Record<string, unknown>[]>;
}

export interface PersonnelCriticalTasksRosterPort {
	listActiveForReadiness(actor: PersonnelRosterActor): Promise<Personnel[]>;
	findForHistory(actor: PersonnelRosterActor, personnelId: string): Promise<Personnel | null>;
	listForBatchImport(actor: PersonnelRosterActor): Promise<Personnel[]>;
	findForCompletionWrite(
		actor: PersonnelRosterActor,
		personnelId: string
	): Promise<{ groupId: string | null; archivedAt: string | null } | null>;
}

export { matchesPersonSearch, matchesSearchTokens, toPersonSearchEntry } from './personSearch';
export type { PersonSearchEntry } from './personSearch';
export {
	compareRosterBands,
	createRosterReadModel,
	formatRosterPersonDisplayName,
	matchesRosterSearch,
	organizationGroupOrder,
	rosterGroupFilterValue
} from './rosterReadModel';
export type {
	CreateRosterReadModelInput,
	PersonnelGroup,
	RosterBand,
	RosterGroupCatalogEntry,
	RosterGroupOrder,
	RosterGroupFilterOption,
	RosterReadModel,
	RosterReadModelView,
	RosterScopeSelection,
	RosterStatus,
	RosterViewOptions
} from './rosterReadModel';

export { groupExportPath } from './groupPath';
export {
	buildGroupTree,
	groupFilterMatcher,
	groupHeadcounts,
	groupRows,
	hasSubGroups,
	soleLeafGroup
} from './groupTree';
export { nestRosterBands, type NestedRosterBand } from './rosterBands';
export type { Band, GroupNode, GroupRow, GroupRowSet, GroupTree, GroupTreeOptions } from './groupTree';

export type { PersonnelLeaderNote } from './personnelLeaderNote.types';

export const personnelLeaderNoteInputSchema = z.object({
	personnelId: z.string().min(1),
	text: z.string().trim().min(1, 'Leader note is required').max(4000)
});

export type PersonnelLeaderNoteInput = z.infer<typeof personnelLeaderNoteInputSchema>;

export const personnelLeaderNoteTextSchema = personnelLeaderNoteInputSchema.extend({
	noteId: z.string().min(1)
});

export { personnelScopeResource } from './personnelScopeResource';

export type { ArchivePersonnelBatchResult } from './personnelArchive.types';

export const PERSONNEL_WORKSPACE_LANE_KEY = 'personnel' as const;

export interface PersonnelWorkspaceData {
	personnel: Personnel[];
	personnelLookup: PersonnelLookup[];
	groups: Group[];
	statusTypes: PersonnelCalendarStatusSnapshot[];
	rankCatalog: OrganizationRankCatalogEntry[];
	pinnedGroups: string[];
	lossWarningWindowDays: number | null;
	awardTrackingAcknowledgedPersonnelIds: string[];
}

export interface PersonnelWorkspaceHydration {
	orgId: string;
	confirmedChangesByTab: ConfirmedChangesByTab;
	personnel: LaneSnapshot<Personnel[]>;
	groups: LaneSnapshot<Group[]>;
	statusTypes: LaneSnapshot<PersonnelCalendarStatusSnapshot[]>;
	pinnedGroups: LaneSnapshot<string[]>;
}

export interface PersonnelWorkspaceResult {
	laneKey: typeof PERSONNEL_WORKSPACE_LANE_KEY;
	data: PersonnelWorkspaceData;
	hydration: PersonnelWorkspaceHydration;
}

export interface PersonnelWorkspaceRestricted {
	laneKey: typeof PERSONNEL_WORKSPACE_LANE_KEY;
	access: 'restricted';
}

export interface PersonnelWorkspaceRouteData {
	[PERSONNEL_WORKSPACE_LANE_KEY]: { data: Promise<PersonnelWorkspaceResult | PersonnelWorkspaceRestricted> };
}

export type {
	PersonnelDetailHeader,
	PersonnelDetailLayoutStreams,
	PersonnelDetailTabCounts,
	PersonnelLogNotes,
	PersonnelLogPageData,
	PersonnelDataSheetPageData,
	PersonnelArchivedPageData
} from './personnel-detail.types';
export type {
	AttentionItem,
	PersonnelAttention,
	PersonnelLossReadiness,
	ReadinessSourceResult
} from './personnelReadiness.types';
export { buildPersonnelAttention } from './personnelAttention';
export { evaluateUpcomingLosses } from './upcomingLoss';
export type { LossCandidate, UpcomingLossRecord } from './upcomingLoss';

export type { PersonnelDataSheetSaveResult, PersonnelExtendedInfo } from './personnelExtendedInfo.types';

const childSchema = z.object({
	name: z.string().trim().max(120),
	age: z.number().int().min(0).max(120).nullable()
});

const dateInputSchema = z
	.string()
	.trim()
	.refine((value) => value === '' || isDateOnly(value), DATE_ONLY_MESSAGE)
	.optional()
	.default('');

const dependentsInputSchema = z
	.preprocess((value) => {
		if (value === '' || value == null) return null;
		if (typeof value === 'number') return Number.isNaN(value) ? null : value;
		if (typeof value === 'string') return Number(value);
		return value;
	}, z.number().int().min(0).max(99).nullable())
	.optional()
	.default(null);

const optionalEmailInputSchema = z.string().email();

export const personnelExtendedInfoInputSchema = z.object({
	personnelId: z.string().min(1),
	dodId: dodIdInputSchema.optional(),
	bloodType: z.string().trim().max(12).optional().default(''),
	basd: dateInputSchema,
	dateOfRank: dateInputSchema,
	maritalStatus: z.string().trim().max(80).optional().default(''),
	maritalStatusDate: dateInputSchema,
	numberOfDependents: dependentsInputSchema,
	children: z.array(childSchema).optional().default([]),
	civilianEducation: z.string().trim().max(500).optional().default(''),
	militaryEducation: z.array(z.string().trim().max(120)).optional().default([]),
	emergencyContactName: z.string().trim().max(160).optional().default(''),
	emergencyContactRelationship: z.string().trim().max(120).optional().default(''),
	emergencyContactPhone: z.string().trim().max(80).optional().default(''),
	spouseName: z.string().trim().max(160).optional().default(''),
	spousePhone: z.string().trim().max(80).optional().default(''),
	vehicleMakeModel: z.string().trim().max(160).optional().default(''),
	vehiclePlate: z.string().trim().max(40).optional().default(''),
	vehicleColor: z.string().trim().max(80).optional().default(''),
	personalEmail: z
		.string()
		.trim()
		.max(255)
		.refine(
			(value) => value === '' || optionalEmailInputSchema.safeParse(value).success,
			'Enter a valid personal email'
		)
		.optional()
		.default(''),
	personalPhone: z.string().trim().max(80).optional().default(''),
	addressStreet: z.string().trim().max(255).optional().default(''),
	addressCity: z.string().trim().max(120).optional().default(''),
	addressState: z.string().trim().max(80).optional().default(''),
	addressZip: z.string().trim().max(20).optional().default('')
});

export type {
	PersonnelCounselingRecord,
	PersonnelCounselingsRead,
	PersonnelDocumentsRead,
	PersonnelDocument,
	PersonnelFollowUpStatus,
	PersonnelFollowUp,
	PersonnelOpenFollowUps,
	PersonnelArchivedArtifact,
	PersonnelArtifactArchiveState,
	PersonnelFollowUpLifecycleState
} from './personnelArtifact.types';

export type { PersonnelSupportReader } from './supportReadTypes';

export interface PersonnelScopeEnforcement {
	requireGroupAccess(personnelId: string): Promise<void>;
	requireGroupAccessBatch(personnelIds: string[]): Promise<void>;
}

export type {
	RankCatalogPersistence,
	RankCatalogSave,
	RankCatalogValues,
	SavedRankCatalogEntry
} from './rankCatalogPersistence';
export type {
	PersonnelSheetPersistence,
	PersonnelDodId,
	PersonnelDodIdSaveFailure,
	PersonnelWorkbookHistoryReader,
	PersonnelSheetEditableValues,
	SavedPersonnelSheet
} from './personnelSheetPersistence';
export { PersonnelDodIdConflict } from './personnelSheetPersistence';
export type {
	PersonnelArtifactReadPersistence,
	CounselingRecordRow,
	PersonnelDocumentRow,
	FollowUpRow,
	LeaderNoteRow
} from './personnelArtifactPersistence';

export const rosterSignalsRequestSchema = z.object({
	personnelIds: z.array(uuidSchema).min(1).max(ROSTER_SIGNAL_BATCH_LIMIT)
});
export type RosterSignalsRequest = z.infer<typeof rosterSignalsRequestSchema>;
export type {
	RanksSettingsData,
	SettingsRankCatalogRow,
	SettingsRankOption,
	SettingsRankServicePackOption,
	SettingsRanksSectionData
} from './ranksSettingsTypes';
export type { GroupReadiness, PoliciesSettingsData } from './policiesSettings';
