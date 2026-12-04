import type { AdvisoryGroupScope } from '$lib/access/memberAccessShape';
import type { ClientAffordance } from '$lib/access/clientAccess';
import type { FeatureLanePolicyAction, PolicyResource } from '$lib/access/policyEvaluator';
import { z } from 'zod';
import { dateOnlySchema, uuidSchema } from '$lib/utils/inputSchemas';
import type { CalendarSuggestion } from './calendarSuggestions';
export {
	calendarStatusSuggestions,
	calendarAssignmentSuggestions,
	calendarSuggestionsInputSchema,
	type CalendarStatusSuggestion,
	type CalendarAssignmentSuggestion,
	type CalendarSuggestion,
	type CalendarSuggestionsInput
} from './calendarSuggestions';
import type {
	AssignmentSource,
	Da6Segment,
	DateKey,
	DateSpan,
	Excusal,
	MonthKey,
	OpenForm,
	PoolRules,
	RosterCode,
	RosterEffect,
	RosterSlotWrite,
	RosterSwap,
	StartingNumber,
	TrackId,
	WeekendMode
} from './roster/rosterTypes';

export type ClosedFormMonth = {
	readonly id: string;
	readonly startsOn: DateKey;
	readonly endsOn: DateKey;
} & ({ readonly readable: true; readonly segment: Da6Segment | null } | { readonly readable: false });

export const AVAILABILITY_BATCH_LIMIT = 500;

export interface CalendarOperationsPageAccess {
	readonly orgUrlSegment: string;
	readonly scopeSet: AdvisoryGroupScope;
	readonly affordanceForFeatureAction: (
		action: FeatureLanePolicyAction,
		resource?: PolicyResource
	) => Pick<ClientAffordance, 'allowed'>;
}

export interface CalendarEventsPageAccess {
	readonly orgId: string;
	readonly orgUrlSegment: string;
	readonly orgName: string;
	readonly userId: string;
	readonly affordanceForFeatureAction: (
		action: FeatureLanePolicyAction,
		resource?: PolicyResource
	) => Pick<ClientAffordance, 'allowed'>;
}

export interface CalendarSettingsPageAccess {
	readonly orgUrlSegment: string;
	readonly affordanceForFeatureAction: (
		action: FeatureLanePolicyAction,
		resource?: PolicyResource
	) => Pick<ClientAffordance, 'allowed' | 'visible'>;
}

export interface StatusType {
	id: string;
	name: string;
	color: string;
	textColor: string;
	shortLabel: string | null;
	rosterEffect: RosterEffect;
	sortOrder: number;
	archivedAt: string | null;
}

export const NEW_STATUS_TYPE_COLORS = { color: '#4a5568', textColor: '#ffffff' } as const;

export interface AvailabilityEntry {
	id: string;
	personnelId: string;
	statusTypeId: string;
	startDate: string;
	endDate: string;
	note?: string | null;
}

export interface SpecialDay {
	id: string;
	date: string;
	name: string;
	type: 'federal-holiday' | 'org-closure';
}

export interface RosterExcusal {
	personId: string;
	reason: string;
	startsOn: string;
}

export interface RosterExcusalSpan {
	assignmentTypeId: string;
	personId: string;
	from: string;
	through: string | null;
}

export interface RosterPoolSpan {
	assignmentTypeId: string;
	from: string;
	through: string | null;
	pool: PoolRules | null;
}

export interface AssignmentType {
	id: string;
	name: string;
	shortName: string;
	assignTo: 'personnel' | 'group';
	color: string;
	textColor?: string;
	poolRules: PoolRules | null;
	weekendMode: WeekendMode;
	excusals: RosterExcusal[];
	showOnCalendar: boolean;
	sortOrder: number;
	archivedAt?: string | null;
}

export const ROSTER_EXCUSAL_REASON_MAX = 120;

export const poolRulesSchema = z.object({
	rank: z.object({ from: z.string().min(1), to: z.string().min(1) }).nullable(),
	mos: z.array(z.string()),
	role: z.array(z.string()),
	groupIds: z.array(z.string())
}) satisfies z.ZodType<PoolRules>;

export const rosterEffectSchema = z.enum(['available', 'A', 'D', 'U']) satisfies z.ZodType<RosterEffect>;
export const weekendModeSchema = z.enum(['same', 'separate', 'none']) satisfies z.ZodType<WeekendMode>;

export function normalizePoolRules(rules: PoolRules): PoolRules | null {
	const distinct = (values: readonly string[]) => [...new Set(values.map((value) => value.trim()))].sort();
	// Saved rules come back from jsonb with its own key order, so every key is rebuilt in one order.
	const normalized = {
		rank: rules.rank && { from: rules.rank.from.trim(), to: rules.rank.to.trim() },
		mos: distinct(rules.mos),
		role: distinct(rules.role),
		groupIds: distinct(rules.groupIds)
	};
	const empty = !normalized.rank && !normalized.mos.length && !normalized.role.length && !normalized.groupIds.length;
	return empty ? null : normalized;
}

export const assignmentTypesSchema = z.array(
	z.object({
		id: z.string(),
		name: z.string(),
		shortName: z.string(),
		assignTo: z.enum(['personnel', 'group']),
		color: z.string(),
		textColor: z.string().optional(),
		poolRules: poolRulesSchema.nullable(),
		weekendMode: weekendModeSchema,
		excusals: z.array(z.object({ personId: z.string(), reason: z.string(), startsOn: z.string() })),
		showOnCalendar: z.boolean(),
		sortOrder: z.number(),
		archivedAt: z.string().nullable().optional()
	})
) satisfies z.ZodType<AssignmentType[]>;

export const statusTypesSchema = z.array(
	z.object({
		id: z.string(),
		name: z.string(),
		color: z.string(),
		textColor: z.string(),
		shortLabel: z.string().nullable(),
		rosterEffect: rosterEffectSchema,
		sortOrder: z.number(),
		archivedAt: z.string().nullable()
	})
) satisfies z.ZodType<StatusType[]>;

export const specialDaysSchema = z.array(
	z.object({
		id: z.string(),
		date: z.string(),
		name: z.string(),
		type: z.enum(['federal-holiday', 'org-closure'])
	})
) satisfies z.ZodType<SpecialDay[]>;

export interface DailyAssignment {
	id: string;
	date: string;
	assignmentTypeId: string;
	assigneeId: string;
}

export interface AssignmentSlotChange {
	date: string;
	assignmentTypeId: string;
	assigneeId: string;
}

export type SavedAssignment = DailyAssignment & { organization_id?: string; created_at?: string };

export type SavedStatusType = StatusType & { organization_id?: string; created_at?: string };

export interface CalendarSuggestionsResult {
	created: CalendarSuggestion[];
	skipped: CalendarSuggestion[];
	failed: Array<CalendarSuggestion & { message: string }>;
	statusTypes: SavedStatusType[];
	assignmentTypes: SavedAssignmentType[];
}

export type SavedAssignmentType = AssignmentType & {
	organization_id?: string;
	created_at?: string;
};

export type SavedSpecialDay = SpecialDay & { organization_id?: string; created_at?: string };
export type SavedFederalHoliday = SavedSpecialDay & { type: 'federal-holiday' };
export type SavedAvailabilityEntry = AvailabilityEntry & { organization_id?: string; created_at?: string };

export interface CalendarDateRange {
	rangeStart: string;
	rangeEnd: string;
}

export interface StatusTypeCreate {
	name: string;
	color?: string;
	textColor?: string;
	shortLabel?: string | null;
	rosterEffect?: RosterEffect;
}

export type StatusTypePatch = Partial<StatusTypeCreate>;

export type StatusTypeUsage = Record<string, number>;

export interface AssignmentTypeDetails {
	name: string;
	shortName: string;
	assignTo: 'personnel' | 'group';
	color?: string;
}

export interface AssignmentTypeCreate extends AssignmentTypeDetails {
	poolRules?: PoolRules | null;
	weekendMode?: WeekendMode;
}

export type AssignmentTypePatch = Partial<AssignmentTypeDetails>;

export interface RosterExcusalInput {
	personId: string;
	reason: string;
}

export interface RosterSettingsInput {
	poolRules: PoolRules | null;
	weekendMode: WeekendMode;
	excusals: RosterExcusalInput[];
	today: string;
}

export interface StatusEffectChange {
	assignmentTypeId: string;
	rosterName: string;
	track: TrackId;
	personId: string;
	person: string;
	change: { kind: 'number'; from: number; to: number } | { kind: 'earlier' | 'days'; days: number };
}

export const statusEffectChangesSchema = z.array(
	z.object({
		assignmentTypeId: z.string(),
		rosterName: z.string(),
		track: z.enum(['all', 'weekday', 'weekend']),
		personId: z.string(),
		person: z.string(),
		change: z.discriminatedUnion('kind', [
			z.object({ kind: z.literal('number'), from: z.number(), to: z.number() }),
			z.object({ kind: z.enum(['earlier', 'days']), days: z.number() })
		])
	})
) satisfies z.ZodType<StatusEffectChange[]>;

const trackSchema = z.enum(['all', 'weekday', 'weekend']);
const rosterCodeSchema = z.enum(['A', 'D', 'U']);

export interface PlannerRoster {
	typeId: string;
	people: string[];
	effects: { code: RosterCode; reason: string }[];
	current: { track: TrackId; standing: number[] }[] | null;
	todayAssignee: string | null;
	excused: string[];
	covered: string[];
	swaps: readonly RosterSwap[];
	conflicts: { date: string; personId: string; code: RosterCode; reason: string }[];
}

export const rosterSwapSchema = z.object({
	id: z.string(),
	days: z.tuple([
		z.object({ date: z.string(), heldBy: z.string() }),
		z.object({ date: z.string(), heldBy: z.string() })
	])
}) satisfies z.ZodType<RosterSwap>;

export interface RosterSwapOptions {
	date: string;
	personId: string;
	days: {
		date: string;
		personId: string;
		warnings: { personId: string; date: string; code: RosterCode; reason: string }[];
	}[];
}

export const rosterSwapOptionsSchema = z.object({
	date: z.string(),
	personId: z.string(),
	days: z.array(
		z.object({
			date: z.string(),
			personId: z.string(),
			warnings: z.array(
				z.object({ personId: z.string(), date: z.string(), code: rosterCodeSchema, reason: z.string() })
			)
		})
	)
}) satisfies z.ZodType<RosterSwapOptions>;

export interface RosterSwapResult {
	saved: SavedAssignment[];
	swap: RosterSwap;
	assignmentTypeId: string;
}

export interface CalendarRosterSwapPersistence {
	swap(input: {
		assignmentTypeId: string;
		today: string;
		days: readonly [{ date: string; was: string }, { date: string; was: string }];
	}): Promise<RosterSwapResult>;
	undo(input: { today: string; swapId: string }): Promise<RosterSwapResult>;
}

export const plannerRostersSchema = z.array(
	z.object({
		typeId: z.string(),
		people: z.array(z.string()),
		effects: z.array(z.object({ code: rosterCodeSchema, reason: z.string() })),
		current: z.array(z.object({ track: trackSchema, standing: z.array(z.number()) })).nullable(),
		todayAssignee: z.string().nullable(),
		excused: z.array(z.string()),
		covered: z.array(z.string()),
		swaps: z.array(rosterSwapSchema),
		conflicts: z.array(z.object({ date: z.string(), personId: z.string(), code: rosterCodeSchema, reason: z.string() }))
	})
) satisfies z.ZodType<PlannerRoster[]>;

export type RosterDay =
	| {
			track: TrackId;
			standing: { personId: string; count: number; effect: { code: RosterCode; reason: string } | null }[];
			formStartsOn?: string;
	  }
	| { track: null; pool: string[] }
	| { track: null; formStartsOn: string; movesStart: boolean };

const rosterDaySchema = z.union([
	z.object({
		track: trackSchema,
		standing: z.array(
			z.object({
				personId: z.string(),
				count: z.number(),
				effect: z.object({ code: rosterCodeSchema, reason: z.string() }).nullable()
			})
		),
		formStartsOn: z.string().optional()
	}),
	z.object({ track: z.null(), pool: z.array(z.string()) }),
	z.object({ track: z.null(), formStartsOn: z.string(), movesStart: z.boolean() })
]) satisfies z.ZodType<RosterDay>;

export const rosterDayReplySchema = rosterDaySchema.nullable();

export interface RosterFillPick {
	date: string;
	personId: string;
	count: number;
	passedOver: { personId: string; count: number; code: RosterCode; reason: string }[];
	returningFrom: string | null;
}

export interface RosterFillPreview {
	picks: RosterFillPick[];
	unfilled: string[];
}

export const rosterFillPreviewSchema = z.object({
	picks: z.array(
		z.object({
			date: z.string(),
			personId: z.string(),
			count: z.number(),
			passedOver: z.array(
				z.object({ personId: z.string(), count: z.number(), code: rosterCodeSchema, reason: z.string() })
			),
			returningFrom: z.string().nullable()
		})
	),
	unfilled: z.array(z.string())
}) satisfies z.ZodType<RosterFillPreview>;

export interface RosterReplacement {
	date: string;
	replacing: { personId: string; count: number | null; effect: { code: RosterCode; reason: string } | null };
	nextUp: string | null;
	candidates: { personId: string; count: number; adjacent: { name: string; day: 'before' | 'after' }[] }[];
	cantPull: { personId: string; count: number; code: RosterCode; reason: string }[];
	selected: string | null;
	repicks: { date: string; was: string; personId: string }[];
	unfilled: string[];
}

export const rosterReplacementSchema = z.object({
	date: z.string(),
	replacing: z.object({
		personId: z.string(),
		count: z.number().nullable(),
		effect: z.object({ code: rosterCodeSchema, reason: z.string() }).nullable()
	}),
	nextUp: z.string().nullable(),
	candidates: z.array(
		z.object({
			personId: z.string(),
			count: z.number(),
			adjacent: z.array(z.object({ name: z.string(), day: z.enum(['before', 'after']) }))
		})
	),
	cantPull: z.array(z.object({ personId: z.string(), count: z.number(), code: rosterCodeSchema, reason: z.string() })),
	selected: z.string().nullable(),
	repicks: z.array(z.object({ date: z.string(), was: z.string(), personId: z.string() })),
	unfilled: z.array(z.string())
}) satisfies z.ZodType<RosterReplacement>;
export type StartingNumbersState = 'editable' | 'locked' | 'carried';

export interface StartingNumbersStatus {
	state: StartingNumbersState;
	numbered: boolean;
}

export const startingNumbersStatusSchema = z
	.object({ state: z.enum(['editable', 'locked', 'carried']), numbered: z.boolean() })
	.nullable() satisfies z.ZodType<StartingNumbersStatus | null>;

export interface StartingNumberInput {
	personId: string;
	track: TrackId;
	count: number;
}

export interface RosterStartingNumbersWrite {
	assignmentTypeId: string;
	formId: string;
	today: string;
	numbers: readonly StartingNumberInput[];
	repicks: readonly Pick<RosterSlotWrite, 'date' | 'assigneeId' | 'was'>[];
}

export type SpecialDayPatch = Partial<Omit<SpecialDay, 'id'>>;

export interface FederalHolidayDefault {
	date: string;
	name: string;
}

export interface AvailabilityCreate {
	setForTaskingId?: string | null;
	personnelId: string;
	statusTypeId: string;
	startDate: string;
	endDate: string;
	note?: string | null;
}

export type AvailabilityPatch = Partial<Omit<AvailabilityCreate, 'personnelId' | 'setForTaskingId'>>;

export const AVAILABILITY_NOTE_MAX_LENGTH = 200;

const reviewedDates = { statusTypeId: uuidSchema, startDate: dateOnlySchema, endDate: dateOnlySchema };

const availabilityImportFields = {
	personnelId: uuidSchema,
	statusTypeId: uuidSchema,
	startDate: dateOnlySchema,
	endDate: dateOnlySchema,
	note: z.string().max(AVAILABILITY_NOTE_MAX_LENGTH).nullable(),
	alongside: z.array(z.object(reviewedDates)).max(AVAILABILITY_BATCH_LIMIT).optional()
};

export const availabilityImportInputSchema = z.object({
	entries: z
		.array(
			z
				.discriminatedUnion('overlap', [
					z.object({ ...availabilityImportFields, overlap: z.enum(['none', 'keep']) }),
					z.object({
						...availabilityImportFields,
						overlap: z.literal('replace'),
						replaces: z
							.array(z.object({ id: uuidSchema, ...reviewedDates, note: availabilityImportFields.note }))
							.min(1)
							.max(AVAILABILITY_BATCH_LIMIT)
					})
				])
				.refine((entry) => entry.endDate >= entry.startDate, {
					message: 'End date must be on or after the start date',
					path: ['endDate']
				})
		)
		.min(1)
		.max(AVAILABILITY_BATCH_LIMIT)
		.refine(
			(entries) =>
				entries.reduce((total, entry) => total + (entry.overlap === 'replace' ? entry.replaces.length : 0), 0) <=
				AVAILABILITY_BATCH_LIMIT,
			{ message: `Replace at most ${AVAILABILITY_BATCH_LIMIT} saved entries per request` }
		)
});

export type AvailabilityImportInput = z.infer<typeof availabilityImportInputSchema>;
export type AvailabilityImportEntry = AvailabilityImportInput['entries'][number];
export type ReviewedAvailabilityEntry = Required<
	Pick<AvailabilityEntry, 'id' | 'statusTypeId' | 'startDate' | 'endDate' | 'note'>
>;
export interface AvailabilityImportWrite
	extends AvailabilityCreate, Pick<AvailabilityImportEntry, 'overlap' | 'alongside'> {
	replaces: readonly ReviewedAvailabilityEntry[];
}

export interface AvailabilityImportResult {
	added: number;
	removed: number;
	errors: Array<{ index: number; message: string }>;
}

export interface CalendarCatalogPersistence {
	listStatusTypes(): Promise<SavedStatusType[]>;
	listStatusTypeLabels(): Promise<Array<{ id: string; name: string }>>;
	createStatusType(input: StatusTypeCreate): Promise<SavedStatusType>;
	updateStatusType(id: string, patch: StatusTypePatch): Promise<SavedStatusType | null>;
	setStatusTypeArchived(id: string, archived: boolean): Promise<SavedStatusType | null>;
	countStatusTypeRecords(): Promise<StatusTypeUsage>;
	deleteStatusType(id: string): Promise<boolean>;
	setStatusTypeOrder(statusTypeIds: readonly string[], expectedStatusTypeIds: readonly string[]): Promise<void>;
	listAssignmentTypes(): Promise<SavedAssignmentType[]>;
	listAssignmentTypeTargets(ids: string[]): Promise<Array<{ id: string; assignTo: 'personnel' | 'group' }>>;
	createAssignmentType(input: AssignmentTypeCreate): Promise<SavedAssignmentType>;
	updateAssignmentType(id: string, patch: AssignmentTypePatch): Promise<SavedAssignmentType | null>;
	deleteAssignmentType(id: string): Promise<boolean>;
	listSpecialDays(range?: CalendarDateRange): Promise<SavedSpecialDay[]>;
	addClosureDays(name: string, dates: readonly string[]): Promise<SavedSpecialDay[]>;
	updateSpecialDay(id: string, patch: SpecialDayPatch): Promise<SavedSpecialDay | null>;
	deleteSpecialDay(id: string): Promise<boolean>;
	resetFederalHolidays(holidays: FederalHolidayDefault[]): Promise<SavedFederalHoliday[]>;
	setCalendarLanes(laneTypeIds: readonly string[], expectedLaneTypeIds: readonly string[]): Promise<void>;
	findOpenRosterForm(assignmentTypeId: string): Promise<OpenForm | null>;
	hasClosedRosterForm(assignmentTypeId: string): Promise<boolean>;
	listClosedRosterForms(assignmentTypeId: string, month: MonthKey): Promise<ClosedFormMonth[]>;
	listRosterExcusals(assignmentTypeId: string, span: DateSpan): Promise<Excusal[]>;
	listRosterExcusalSpans(span: DateSpan): Promise<RosterExcusalSpan[]>;
	listRosterPoolSpans(span: DateSpan): Promise<RosterPoolSpan[]>;
	listRosterSwaps(assignmentTypeId: string, span: DateSpan): Promise<RosterSwap[]>;
	setRosterExcusals(assignmentTypeId: string, today: string, excusals: readonly RosterExcusalInput[]): Promise<void>;
	closeRosterForm(input: RosterFormClose): Promise<string>;
	endRosterForm(input: Omit<RosterFormClose, 'poolRules' | 'weekendMode' | 'carry'>): Promise<void>;
}

export interface RosterFormClose {
	assignmentTypeId: string;
	formId: string;
	today: string;
	poolRules: PoolRules | null;
	weekendMode: WeekendMode;
	record: { segments: readonly Da6Segment[] } | null;
	carry: readonly Omit<StartingNumber, 'origin'>[];
}

export interface CalendarAvailabilityPersistence extends CalendarAvailabilityRemovalPort {
	listOverlapping(
		input: CalendarDateRange & { personnelId?: string; personnelIds?: string[]; orderByEndDate?: boolean }
	): Promise<SavedAvailabilityEntry[]>;
	listPersonnelHistory(personnelId: string): Promise<SavedAvailabilityEntry[]>;
	findReference(id: string): Promise<{ personnelId: string } | null>;
	create(input: AvailabilityCreate): Promise<SavedAvailabilityEntry>;
	update(id: string, patch: AvailabilityPatch): Promise<SavedAvailabilityEntry>;
	createMany(inputs: AvailabilityCreate[]): Promise<SavedAvailabilityEntry[]>;
	deleteUnchanged(entries: readonly AvailabilityEntry[]): Promise<string[]>;
	restoreRemoved(entries: readonly { id: string; personnelId: string }[]): Promise<SavedAvailabilityEntry[]>;
	insertReplacing(
		entries: readonly AvailabilityImportWrite[]
	): Promise<{ inserted: number; deleted: number; stale: number[] }>;
}

export interface CalendarAssignmentReader {
	listRange(range: CalendarDateRange & { assigneeIds?: readonly string[] }): Promise<SavedAssignment[]>;
	listDayReferences(
		date: string,
		assignmentTypeId?: string
	): Promise<
		Array<{
			assignmentTypeId: string;
			assigneeId: string;
		}>
	>;
	listRosterDetailDays(
		assignmentTypeId: string,
		span: { from: string; through: string }
	): Promise<Array<{ date: string; assigneeId: string; source: AssignmentSource }>>;
	listSlotReferences(slots: Array<{ date: string; assignmentTypeId: string }>): Promise<
		Array<{
			date: string;
			assignmentTypeId: string;
			assigneeId: string;
		}>
	>;
}

export interface CalendarAssignmentReplacementPort {
	replace(orgId: string, replaceDays: string[], slots: AssignmentSlotChange[]): Promise<SavedAssignment[]>;
	writeRoster(orgId: string, slots: readonly RosterSlotWrite[]): Promise<SavedAssignment[]>;
	setRosterStartingNumbers(orgId: string, input: RosterStartingNumbersWrite): Promise<SavedAssignment[]>;
}

export interface CalendarAvailabilityRemovalPort {
	findPersonnelIds(ids: string[]): Promise<string[]>;
	deleteIds(ids: string[]): Promise<number>;
}

export type { CalendarSupportReader } from './supportReadTypes';
export type {
	CalendarProjection,
	CalendarProjectionRead,
	ProjectedCommitment,
	ProjectedEvent,
	ProjectedSuspense
} from './projection/calendarProjection';
export type { AssignmentSource } from './roster/rosterTypes';
export type {
	TaskingAttentionKind,
	TaskingAttentionProjection,
	TaskingAttentionRow
} from './taskings/taskingAttentionModel';

export { compareOverlappingEntries, shownEntryByPerson, sortedStatusTypes } from './dayStatuses';

export type { TaskingRowFacts, TaskingWorkspace, EventTaskingSummary } from './taskings/taskingReadModel';
export type { StaffingPersonState, StaffingAdvisories, StaffingAdvisory } from './taskings/staffing/staffingModel';

export type { TaskingConflict, TaskingOnTrackRow } from './taskings/taskingAttentionModel';
