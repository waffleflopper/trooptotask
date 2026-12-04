import type { Component } from 'svelte';
import { indexAssignmentsBySlot, openAssignmentDates, takesDutyOn, type AssignmentType } from '$features/calendar';
import type { FeatureLanePolicyAction, PolicyResource } from '$lib/access/policyEvaluator';
import { toDayNumber } from '$lib/utils/dayNumber';
import type { DashboardPageUpdates } from '../dashboardPageUpdates';
import type { DashboardScreenModel } from '../read-model/dashboardScreenModel.svelte';
import type { DashboardAccess } from './dashboardAccess';
import type { DashboardInputs } from './dashboardInputs';

export type NeedsYouSeverity = 'danger' | 'warning' | 'info';

interface NeedsYouItemBase {
	id: string;
	title: string;
	subtitle: string;
	timing: string;
	href: string;
	onOpen?: () => void;
	action: NeedsYouAction | null;
}

export interface NeedsYouPanelProps {
	model: DashboardScreenModel;
	access: DashboardAccess;
	updates: DashboardPageUpdates;
	save: (command: () => Promise<void>) => Promise<void>;
	saving: boolean;
	failure: string | null;
	close: () => void;
}

export interface NeedsYouPanel {
	component: Component<NeedsYouPanelProps & Record<string, unknown>>;
	props: Record<string, unknown>;
}

export function needsYouPanel<P extends object>(component: Component<NeedsYouPanelProps & P>, props: P): NeedsYouPanel {
	return { component: component as unknown as NeedsYouPanel['component'], props: props as Record<string, unknown> };
}

export type NeedsYouAction = {
	label: string;
	policy: FeatureLanePolicyAction;
	resource?: PolicyResource;
} & (
	| { mode: 'run'; run: (updates: DashboardPageUpdates) => Promise<void> }
	| { mode: 'dialog' | 'expand'; open: () => Promise<NeedsYouPanel> }
	| { mode: 'link'; href: string }
);

interface LateItem {
	urgency: { daysLate: number };
}

interface DatedItem {
	urgency: { date: string };
}

export type NeedsYouItem =
	| (NeedsYouItemBase & LateItem & { kind: 'overdue'; ratingSchemeEntryId: string })
	| (NeedsYouItemBase & LateItem & { kind: 'expired'; trainingTypeId: string; personnelIds: readonly string[] })
	| (NeedsYouItemBase & DatedItem & { kind: 'unfilled'; assignmentTypeId: string; openDates: readonly string[] })
	| (NeedsYouItemBase & DatedItem & { kind: 'stalled'; onboardingId: string; stepId: string })
	| (NeedsYouItemBase & DatedItem & { kind: 'dueSoon'; trainingTypeId: string; personnelIds: readonly string[] })
	| (NeedsYouItemBase & DatedItem & { kind: 'leaving'; personnelId: string })
	| (NeedsYouItemBase & LateItem & { kind: 'taskingOverdue'; taskingId: string })
	| (NeedsYouItemBase & DatedItem & { kind: 'taskingBlocked' | 'taskingShort' | 'taskingConflict'; taskingId: string })
	| (NeedsYouItemBase & DatedItem & { kind: 'adminApprovals'; approvalKind: 'archive' | 'deletion' })
	| (NeedsYouItemBase & DatedItem & { kind: 'invitationNotDelivered' | 'invitationExpiring'; invitationId: string });

export type NeedsYouKind = NeedsYouItem['kind'];

export const NEEDS_YOU_KINDS = [
	{ kind: 'overdue', label: 'Past thru', severity: 'danger', tier: 0 },
	{ kind: 'taskingOverdue', label: 'Overdue', severity: 'danger', tier: 0 },
	{ kind: 'expired', label: 'Expired', severity: 'danger', tier: 1 },
	{ kind: 'taskingBlocked', label: 'Blocked', severity: 'danger', tier: 2 },
	{ kind: 'unfilled', label: 'Unfilled', severity: 'warning', tier: 3 },
	{ kind: 'taskingShort', label: 'Short', severity: 'warning', tier: 3 },
	{ kind: 'stalled', label: 'Stalled', severity: 'warning', tier: 4 },
	{ kind: 'dueSoon', label: 'Due soon', severity: 'warning', tier: 5 },
	{ kind: 'taskingConflict', label: 'Conflict', severity: 'warning', tier: 2 },
	{ kind: 'invitationNotDelivered', label: 'Not delivered', severity: 'danger', tier: 2 },
	{ kind: 'adminApprovals', label: 'Approval', severity: 'warning', tier: 3 },
	{ kind: 'invitationExpiring', label: 'Expiring', severity: 'warning', tier: 5 },
	{ kind: 'leaving', label: 'Leaving', severity: 'info', tier: 6 }
] as const satisfies readonly { kind: NeedsYouKind; label: string; severity: NeedsYouSeverity; tier: number }[];

export type NeedsYouKindInfo = (typeof NEEDS_YOU_KINDS)[number];

const KIND_INFO = new Map<NeedsYouKind, NeedsYouKindInfo>(NEEDS_YOU_KINDS.map((info) => [info.kind, info]));

export function needsYouKindInfo(kind: NeedsYouKind): NeedsYouKindInfo {
	return KIND_INFO.get(kind)!;
}

export const DUTY_FILL_DAYS = 7;

export function openDutyDates(inputs: DashboardInputs, type: AssignmentType): string[] {
	const holidays = new Set(inputs.specialDays.map((day) => toDayNumber(day.date)));
	const dutyDays = inputs.forecastDays.filter((date) => takesDutyOn(type, toDayNumber(date), holidays));
	return openAssignmentDates(indexAssignmentsBySlot(inputs.assignments), type.id, dutyDays);
}

export const NEEDS_YOU_FULL_LENGTH = 9;
export const NEEDS_YOU_FOLDED_LENGTH = 7;

export interface NeedsYouFold {
	count: number;
	titles: readonly string[];
}

export interface NeedsYouQueue {
	ranked: readonly NeedsYouItem[];
	rows: readonly NeedsYouItem[];
	fold: NeedsYouFold | null;
}

function compareUrgency(a: NeedsYouItem, b: NeedsYouItem): number {
	if ('daysLate' in a.urgency && 'daysLate' in b.urgency) return b.urgency.daysLate - a.urgency.daysLate;
	if ('date' in a.urgency && 'date' in b.urgency) return a.urgency.date.localeCompare(b.urgency.date);
	return 0;
}

function compareItems(a: NeedsYouItem, b: NeedsYouItem): number {
	return (
		KIND_INFO.get(a.kind)!.tier - KIND_INFO.get(b.kind)!.tier ||
		compareUrgency(a, b) ||
		a.title.localeCompare(b.title) ||
		a.id.localeCompare(b.id)
	);
}

export function buildNeedsYouQueue(sources: readonly (readonly NeedsYouItem[])[]): NeedsYouQueue {
	const ranked = sources.flat().sort(compareItems);
	if (ranked.length <= NEEDS_YOU_FULL_LENGTH) return { ranked, rows: ranked, fold: null };

	const folded = ranked.slice(NEEDS_YOU_FOLDED_LENGTH);
	return {
		ranked,
		rows: ranked.slice(0, NEEDS_YOU_FOLDED_LENGTH),
		fold: { count: folded.length, titles: folded.map((item) => item.title) }
	};
}
