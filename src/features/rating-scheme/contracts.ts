import type { ConfirmedChangesByTab } from '$lib/utils/laneSnapshot';
import type { LaneSnapshot } from '$lib/utils/laneSnapshot';
import type { CapabilityMap, MembershipRole, GroupCoverage } from '$lib/access/memberAccessShape';
import type { PersonnelLookup } from '$features/personnel/contracts';
import type { RatingSchemeEntry, WorkflowStatus } from './rating-scheme.types';
import type {
	FeatureLanePolicyAction,
	OrganizationGovernancePolicyAction,
	PolicyResource
} from '$lib/access/policyEvaluator';

export interface RatingSchemeAffordance {
	readonly allowed: boolean;
	readonly visible: boolean;
	readonly disabled: boolean;
	readonly explanation: string;
}
export interface RatingSchemePageAccess {
	readonly affordanceForFeatureAction: (
		action: FeatureLanePolicyAction,
		resource?: PolicyResource
	) => RatingSchemeAffordance;
	readonly affordanceForGovernanceAction: (
		action: OrganizationGovernancePolicyAction,
		resource?: PolicyResource
	) => RatingSchemeAffordance;
}

export type {
	PersonnelActiveEvaluation,
	RatingSchemeEntry,
	RatingDueStatus,
	WorkflowStatus,
	WorkflowStep,
	ReportType,
	ReportTypeOption
} from './rating-scheme.types';
export {
	OER_REPORT_TYPES,
	NCOER_REPORT_TYPES,
	WOER_REPORT_TYPES,
	WORKFLOW_STEPS,
	RATING_STATUS_COLORS
} from './rating-scheme.types';

export const RATING_SCHEME_WORKSPACE_LANE_KEY = 'ratingScheme' as const;

export interface RatingSchemeWorkspaceData {
	personnelLookup: PersonnelLookup[];
	ratingSchemeEntries: RatingSchemeEntry[];
}

export interface RatingSchemeEntryEditorData {
	entry: RatingSchemeEntry;
	personnelLookup: PersonnelLookup[];
}

export interface SavedRatingSchemeEntry extends RatingSchemeEntry {
	readonly organization_id: string;
	readonly created_at: string;
	readonly updated_at: string;
}

export interface RatingSchemeCreateValues {
	ratedPersonId: string;
	evalType: RatingSchemeEntry['evalType'];
	ratingPeriodStart: string;
	ratingPeriodEnd: string;
	raterPersonId?: string | null;
	raterName?: string | null;
	seniorRaterPersonId?: string | null;
	seniorRaterName?: string | null;
	intermediateRaterPersonId?: string | null;
	intermediateRaterName?: string | null;
	reviewerPersonId?: string | null;
	reviewerName?: string | null;
	notes?: string | null;
	reportType?: string | null;
}

export type RatingSchemePatchValues = Partial<RatingSchemeCreateValues>;

export interface RatingSchemeWriteReference {
	ratedPersonId: string;
	raterPersonId: string | null;
	seniorRaterPersonId: string | null;
	intermediateRaterPersonId: string | null;
	reviewerPersonId: string | null;
}

export interface RatingSchemeRaterChange {
	changeDate: string;
	raterPersonId: string | null;
	raterName: string | null;
}

export interface RatingSchemeMove {
	from: WorkflowStatus | null;
	to: WorkflowStatus | null;
}

export interface RatingSchemeTransition {
	entry: SavedRatingSchemeEntry;
	moved: boolean;
}

export interface RatingSchemeRaterChangeResult {
	entry: SavedRatingSchemeEntry;
	successor: SavedRatingSchemeEntry | null;
}

export interface RatingSchemeArchiveResult {
	entry: SavedRatingSchemeEntry;
	changed: boolean;
}

export interface RatingSchemePersistence {
	listWorkspace(): Promise<SavedRatingSchemeEntry[]>;
	findWriteReference(id: string): Promise<RatingSchemeWriteReference | null>;
	listPersonReadiness(personnelId: string): Promise<SavedRatingSchemeEntry[]>;
	countEntries(): Promise<number>;
	create(input: RatingSchemeCreateValues): Promise<SavedRatingSchemeEntry>;
	update(id: string, patch: RatingSchemePatchValues): Promise<SavedRatingSchemeEntry | null>;
	delete(id: string): Promise<void>;
	transition(id: string, move: RatingSchemeMove): Promise<RatingSchemeTransition>;
	setArchived(id: string, archived: boolean): Promise<RatingSchemeArchiveResult>;
	changeRater(id: string, change: RatingSchemeRaterChange): Promise<RatingSchemeRaterChangeResult>;
}

export interface RatingSchemeWorkspaceHydration {
	orgId: string;
	confirmedChangesByTab: ConfirmedChangesByTab;
	ratingSchemeEntries: LaneSnapshot<RatingSchemeEntry[]>;
}
export interface RatingSchemeWorkspaceResult {
	laneKey: typeof RATING_SCHEME_WORKSPACE_LANE_KEY;
	data: RatingSchemeWorkspaceData;
	hydration: RatingSchemeWorkspaceHydration;
}
export interface RatingSchemeWorkspaceRestricted {
	laneKey: typeof RATING_SCHEME_WORKSPACE_LANE_KEY;
	access: 'restricted';
}
export interface RatingSchemeWorkspaceRouteData {
	ratingScheme: { data: Promise<RatingSchemeWorkspaceResult | RatingSchemeWorkspaceRestricted> };
}

export interface RatingSchemeDueEntry {
	id: string;
	ratedPersonId: string;
	ratedPersonName?: string;
	evalType: 'OER' | 'NCOER' | 'WOER';
	ratingPeriodEnd: string;
	workflowStatus: WorkflowStatus | null;
}

export interface RatingSchemeDueActor {
	readonly userId: string;
	readonly orgId: string;
	readonly role: MembershipRole;
	readonly isPrivileged: boolean;
	readonly capabilityMap: CapabilityMap;
	readonly scopeSet: GroupCoverage;
}

export interface RatingSchemeDuePort {
	listDueEntries(actor: RatingSchemeDueActor): Promise<RatingSchemeDueEntry[]>;
}

export { getRatingDueStatus } from './utils/ratingScheme';
export { isEvaluationCompleted, parseWorkflowStatus } from './utils/evaluationWorkflow';
export { isArchivedPerson, toArchivedPersonIds } from './archivedPeople';
export type { ArchivedPersonIds } from './archivedPeople';

export type { RatingSchemeSupportReader } from './supportReadTypes';
