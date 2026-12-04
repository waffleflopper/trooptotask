import type { Group, RankCatalogEntry } from '$features/personnel/contracts';

export type DateKey = string;
export type MonthKey = string;

export interface RosterAvailability {
	readonly personnelId: string;
	readonly statusTypeId: string;
	readonly startDate: DateKey;
	readonly endDate: DateKey;
}

interface AssignmentSlot {
	readonly date: DateKey;
	readonly assignmentTypeId: string;
	readonly assigneeId: string;
}

export interface DateSpan {
	readonly from: DateKey;
	readonly through: DateKey;
}

export type WeekendMode = 'same' | 'separate' | 'none';

export type TrackId = 'all' | 'weekday' | 'weekend';

export type RosterEffect = 'available' | 'A' | 'D' | 'U';
export type RosterCode = Exclude<RosterEffect, 'available'>;
export type AssignmentSource = 'manual' | 'roster';

export type PoolRules = {
	readonly rank: { readonly from: string; readonly to: string } | null;
	readonly mos: readonly string[];
	readonly role: readonly string[];
	readonly groupIds: readonly string[];
};

export interface RosterRules {
	readonly pool: PoolRules | null;
	readonly weekendMode: WeekendMode;
}

export interface Excusal {
	readonly personId: string;
	readonly reason: string;
	readonly from: DateKey;
	readonly through: DateKey | null;
}

export interface PersonState {
	readonly from: DateKey;
	readonly active: boolean;
	readonly rank: string;
	readonly mos: string;
	readonly clinicRole: string;
	readonly groupId: string | null;
}

export interface RosterPerson {
	readonly id: string;
	readonly rank: string;
	readonly lastName: string;
	readonly firstName: string;
	readonly states: readonly [PersonState, ...PersonState[]];
}

export interface RosterStatusType {
	readonly id: string;
	readonly name: string;
	readonly rosterEffect: RosterEffect;
}

export type RosterAssignment = AssignmentSlot & {
	readonly source: AssignmentSource;
};

export interface SwapDay {
	readonly date: DateKey;
	readonly heldBy: string;
}

export interface RosterSwap {
	readonly id: string;
	readonly days: readonly [SwapDay, SwapDay];
}

export interface StartingNumber {
	readonly personId: string;
	readonly track: TrackId;
	readonly count: number;
	readonly origin: 'typed' | 'carried';
}

export interface OpenForm {
	readonly kind: 'open';
	readonly id: string;
	readonly startsOn: DateKey;
	readonly rules: RosterRules;
	readonly startingNumbers: readonly StartingNumber[];
}

export interface ClosedForm {
	readonly kind: 'closed';
	readonly id: string;
	readonly startsOn: DateKey;
	readonly endsOn: DateKey;
	readonly rules: RosterRules;
	readonly segments: readonly Da6Segment[];
}

export type RosterForm = OpenForm | ClosedForm;

export interface RosterCheckpoint {
	readonly formId: string;
	readonly after: DateKey;
	readonly entries: readonly {
		readonly personId: string;
		readonly track: TrackId;
		readonly count: number;
		readonly onRoster: boolean;
	}[];
}

export interface RosterFacts {
	readonly today: DateKey;
	readonly window: DateSpan;
	readonly type: { readonly id: string; readonly name: string };
	readonly form: OpenForm;
	readonly people: readonly RosterPerson[];
	readonly excusals: readonly Excusal[];
	readonly swaps: readonly RosterSwap[];
	readonly groups: readonly Group[];
	readonly rankCatalog: readonly RankCatalogEntry[];
	readonly statusTypes: readonly RosterStatusType[];
	readonly availability: readonly RosterAvailability[];
	readonly holidays: readonly DateKey[];
	readonly assignments: readonly RosterAssignment[];
	readonly assignmentTypeNames: ReadonlyMap<string, string>;
}

export type PickPlan =
	| { readonly kind: 'stored' }
	| { readonly kind: 'fill'; readonly days: DateSpan }
	| { readonly kind: 'repick'; readonly after: DateKey };

export type Effect = { readonly code: 'available' } | { readonly code: RosterCode; readonly reason: string };

export interface Standing {
	readonly personId: string;
	readonly count: number;
	readonly effect: Effect;
}

export interface CurrentCount {
	readonly personId: string;
	readonly count: number;
	readonly effect: Effect;
}

export interface TrackCounts {
	readonly track: TrackId;
	readonly counts: readonly CurrentCount[];
}

export type DayDetail =
	| {
			readonly kind: 'stored';
			readonly personId: string;
			readonly source: AssignmentSource;
			readonly heldBy: string | null;
			readonly served: boolean;
			readonly onRoster: boolean;
			readonly effect: Effect;
	  }
	| { readonly kind: 'planned'; readonly personId: string; readonly was: string | null };

export interface RosterDay {
	readonly date: DateKey;
	readonly track: TrackId;
	readonly detail: DayDetail | null;
	readonly standing: readonly Standing[];
	readonly rulePick: string | null;
}

export interface PlannedChange {
	readonly date: DateKey;
	readonly track: TrackId;
	readonly personId: string;
	readonly count: number;
	readonly was: string | null;
	readonly passedOver: readonly Standing[];
	readonly returningFrom: string | null;
}

export type EntryCause = 'form-start' | 'joined' | 'matched' | 'reinstated' | 'reactivated';
export type LeaveCause = 'excused' | 'archived' | 'unmatched';

export type PoolChange =
	| { readonly date: DateKey; readonly personId: string; readonly kind: 'enter'; readonly cause: EntryCause }
	| { readonly date: DateKey; readonly personId: string; readonly kind: 'leave'; readonly cause: LeaveCause };

export interface RosterRun {
	readonly facts: RosterFacts;
	readonly effectOn: (personId: string, date: DateKey) => Effect;
	readonly days: readonly RosterDay[];
	readonly byDate: ReadonlyMap<DateKey, RosterDay>;
	readonly current: readonly TrackCounts[] | null;
	readonly poolChanges: readonly PoolChange[];
	readonly changes: readonly PlannedChange[];
	readonly unfilled: readonly DateKey[];
	readonly excludedDates: readonly DateKey[];
	readonly end: RosterCheckpoint;
}

export interface PersonRef {
	readonly personId: string;
	readonly rank: string;
	readonly lastName: string;
	readonly firstName: string;
}

export type Da6Cell =
	| null
	| { readonly kind: 'count'; readonly count: number }
	| { readonly kind: 'away'; readonly count: number; readonly reason: string }
	| { readonly kind: 'code'; readonly code: 'D' | 'U'; readonly count: number; readonly reason: string }
	| { readonly kind: 'detail'; readonly count: number; readonly when: 'served' | 'planned' };

export interface Da6PassedOver extends PersonRef {
	readonly count: number;
	readonly code: RosterCode;
	readonly reason: string;
}

export interface Da6Column {
	readonly date: DateKey;
	readonly track: TrackId;
	readonly when: 'served' | 'planned';
	readonly pick: PersonRef;
	readonly heldBy: PersonRef | null;
	readonly source: AssignmentSource;
	readonly passedOver: readonly Da6PassedOver[];
	readonly rulePick: PersonRef | null;
}

export type Da6Remark =
	| {
			readonly kind: 'excused';
			readonly who: PersonRef;
			readonly reason: string;
			readonly from: DateKey;
			readonly through: DateKey | null;
	  }
	| { readonly kind: 'left'; readonly who: PersonRef; readonly on: DateKey; readonly cause: 'archived' | 'unmatched' }
	| {
			readonly kind: 'joined';
			readonly who: PersonRef;
			readonly on: DateKey;
			readonly cause: 'joined' | 'matched' | 'reactivated';
	  }
	| {
			readonly kind: 'swapped';
			readonly who: PersonRef;
			readonly on: DateKey;
			readonly with: PersonRef;
			readonly other: DateKey;
	  }
	| { readonly kind: 'outside'; readonly who: PersonRef; readonly date: DateKey };

export interface Da6Segment {
	readonly formId: string;
	readonly formState: 'open' | 'closed';
	readonly natureOfDuty: string;
	readonly month: MonthKey;
	readonly weekendMode: WeekendMode;
	readonly columns: readonly Da6Column[];
	readonly rows: readonly PersonRef[];
	readonly cells: readonly (readonly Da6Cell[])[];
	readonly remarks: readonly Da6Remark[];
}

export interface ReplacementCandidate extends Standing {
	readonly adjacent: readonly { readonly name: string; readonly day: 'before' | 'after' }[];
}

export interface ReplacementOptions {
	readonly day: RosterDay;
	readonly nextUp: string | null;
	readonly candidates: readonly ReplacementCandidate[];
	readonly cantPull: readonly Standing[];
}

export interface CountChange {
	readonly date: DateKey;
	readonly personId: string;
	readonly track: TrackId;
	readonly from: Da6Cell;
	readonly to: Da6Cell;
}

export type RosterSlotWrite = AssignmentSlot & { readonly was: string | null; readonly source: AssignmentSource };

export type RosterSlotChange = RosterSlotWrite & { readonly source: 'roster' };
