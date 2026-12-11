import type { ConfirmedChangesByTab } from '$lib/utils/laneSnapshot';
import type { DatedLaneSnapshot, LaneSnapshot } from '$lib/utils/laneSnapshot';
import type { Personnel, Group } from '$features/personnel/contracts';
import type {
	AssignmentType,
	AvailabilityEntry,
	CalendarDateRange,
	SpecialDay,
	StatusType,
	DailyAssignment
} from '$features/calendar/contracts';
import type { TrainingType } from '$features/training/contracts';
import type { RatingSchemeDueEntry } from '$features/rating-scheme/contracts';
import type { PersonnelOnboarding } from '$features/onboarding/contracts';
import type { TrainingSummary } from '$features/training/contracts';
import type { CalendarProjection, TaskingAttentionProjection } from '$features/calendar/contracts';
import type { AdminAttentionSnapshot } from '$features/organization/contracts';
import type { FeatureKey } from '$lib/access/featureSwitches';

export interface DashboardIctlMosReadiness {
	mos: string;
	personnelCount: number;
	readinessPercent: number;
}

export interface DashboardIctlTrendPoint {
	month: string;
	label: string;
	readinessPercent: number;
}

export interface DashboardIctlTaskConcern {
	taskId: string;
	taskCode: string;
	taskName: string;
	percentComplete: number;
	soldierGapCount: number;
}

export interface DashboardIctlAtRiskSoldier {
	personnelId: string;
	soldierName: string;
	mos: string;
	rank: string;
	groupName: string;
	readinessPercent: number;
	tasksExpiringSoonCount: number;
	daysSinceLastIctUpdate: number | null;
}

export interface DashboardIctlSummary {
	hasActiveTasks: boolean;
	overallReadinessPercent: number;
	overallDeltaPercent: number;
	readyCount: number;
	applicableCount: number;
	soldiersBelowThresholdCount: number;
	soldiersAtRiskCount: number;
	soldiersBelowThresholdTotal: number;
	thresholdPercent: number;
	expiringSoonCount: number;
	expiringSoonAffectedSoldiers: number;
	expiringSoonWindowDays: number;
	tasksBelowThresholdCount: number;
	projectedReadinessPercent: number;
	mosReadiness: DashboardIctlMosReadiness[];
	trend: DashboardIctlTrendPoint[];
	tasksBelowThreshold: DashboardIctlTaskConcern[];
	atRiskSoldiers: DashboardIctlAtRiskSoldier[];
}

export interface DashboardViewerDay {
	date: string;
	timeZone: string;
}

export const FORECAST_DAYS = 14;

export interface DashboardTaskings {
	attention: TaskingAttentionProjection;
	forecast: Pick<CalendarProjection, 'events' | 'suspenses'>;
}

export type DashboardTaskingsState =
	| { status: 'off' }
	| { status: 'pending' }
	| { status: 'failed' }
	| ({ status: 'ready' } & DashboardTaskings);

export type DashboardAdminAttentionState =
	| { status: 'off' }
	| { status: 'pending' }
	| { status: 'failed' }
	| ({ status: 'ready' } & AdminAttentionSnapshot);

export interface DashboardPageData {
	orgId: string;
	orgName: string;
	userId: string | null;
	viewerDay: DashboardViewerDay;
	disabledFeatures: readonly FeatureKey[];
	dashboard: DashboardWorkspaceResult;
	trainingSummary: TrainingSummary | null;
	ictlSummary: DashboardIctlSummary | null;
	onboardingTrainingCompletions: string[];
	summaryState: 'pending' | 'ready' | 'failed';
	taskings: DashboardTaskingsState;
	adminAttention: DashboardAdminAttentionState;
	[key: string]: unknown;
}

export interface DashboardBootstrap {
	availabilityEntries: AvailabilityEntry[] | Promise<AvailabilityEntry[]>;
	assignmentTypes: AssignmentType[];
	todayAssignments: DailyAssignment[] | Promise<DailyAssignment[]>;
	range: CalendarDateRange;
	pinnedGroups: string[];
	ratingSchemeEntries: RatingSchemeDueEntry[];
	activeOnboardings: PersonnelOnboarding[];
	hasAnyOnboardingTemplate: boolean;
	personnel: Personnel[];
	groups: Group[];
	statusTypes: StatusType[];
	trainingTypes: TrainingType[];
	lossWarningWindowDays: number;
	strengthFloorPercent: number;
	trainingReadinessGoalPercent: number;
	awardTrackingAcknowledgedPersonnelIds: string[];
	specialDays: SpecialDay[];
}

export const DASHBOARD_WORKSPACE_KEY = 'dashboard' as const;
export type DashboardWorkspaceData = DashboardBootstrap;

export interface DashboardAssignmentsHydrationItems {
	types: AssignmentType[];
	assignments: DailyAssignment[];
}

export interface DashboardWorkspaceHydration {
	orgId: string;
	confirmedChangesByTab: ConfirmedChangesByTab;
	personnel: LaneSnapshot<Personnel[]>;
	groups: LaneSnapshot<Group[]>;
	statusTypes: LaneSnapshot<StatusType[]>;
	availabilityEntries: DatedLaneSnapshot<AvailabilityEntry[]>;
	calendarAssignments: DatedLaneSnapshot<DashboardAssignmentsHydrationItems>;
	trainingTypes: LaneSnapshot<TrainingType[]>;
	pinnedGroups: LaneSnapshot<string[]>;
}

export interface DashboardWorkspaceResult {
	workspaceKey: typeof DASHBOARD_WORKSPACE_KEY;
	data: DashboardWorkspaceData;
	hydration: DashboardWorkspaceHydration;
}

export type StarterConfigurationPackId = 'first-week-operations';

export type StarterConfigurationPackArtifactFamilyId = 'training-types' | 'onboarding-template';

export interface StarterConfigurationPackResultItem {
	family: StarterConfigurationPackArtifactFamilyId;
	name: string;
}

export interface StarterConfigurationPackFailedItem extends StarterConfigurationPackResultItem {
	message: string;
}

export interface StarterConfigurationPackApplyResult {
	packId: StarterConfigurationPackId;
	packName: string;
	created: StarterConfigurationPackResultItem[];
	skipped: StarterConfigurationPackResultItem[];
	failed: StarterConfigurationPackFailedItem[];
}

export { formatDashboardDisplayDate, formatDashboardTitleDate } from './dashboardDate';
export interface DashboardPageSummaryData {
	trainingSummary: TrainingSummary | null;
	ictlSummary: DashboardIctlSummary | null;
	onboardingTrainingCompletions: string[];
	onboardingPersonnelIds: string[];
}
