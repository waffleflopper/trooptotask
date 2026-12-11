import type { Component } from 'svelte';
import { FEATURE_SWITCHES, type FeatureKey } from '$lib/access/featureSwitches';
import type { DashboardPageUpdates } from '../dashboardPageUpdates';
import type { DashboardScreenModel } from '../read-model/dashboardScreenModel.svelte';
import type { DashboardAccess } from './dashboardAccess';
import type { DashboardInputs } from './dashboardInputs';
import {
	placeForecastLaneMarks,
	type DashboardForecastLaneView,
	type ForecastLaneRead,
	type ForecastLegendEntry
} from './forecastLanes';
import { buildNeedsYouQueue, type NeedsYouItem, type NeedsYouQueue } from './needsYou';

export type DashboardSectionId = 'availability' | 'administration' | FeatureKey;

export type NeedsYouSource = (inputs: DashboardInputs) => readonly NeedsYouItem[];

export type NeedsYouLoad = {
	label: string;
	retry: (updates: DashboardPageUpdates) => void;
} & ({ state: 'pending' | 'failed' } | { state: 'partial'; unlisted: number; href: string });

export type ReadinessTone = 'good' | 'warning' | 'critical';

export interface ReadinessShare {
	label: string;
	count: number;
	tone: ReadinessTone;
}

export type ReadinessGraphic =
	| { kind: 'shares'; shares: readonly ReadinessShare[] }
	| { kind: 'timeline'; ticks: readonly { id: string; offsetPercent: number }[] };

export interface ReadinessFigures {
	state: 'ready';
	figure: string;
	figureTone?: ReadinessTone;
	suffix: string;
	trend?: number;
	graphic: ReadinessGraphic;
	note: string;
}

export type ReadinessColumn = {
	id: string;
	title: string;
	link: { label: string; href: string };
} & (ReadinessFigures | { state: 'pending' | 'failed'; subject: string; placeholder: string });

export type ReadinessSource = (inputs: DashboardInputs, access: DashboardAccess) => ReadinessColumn | null;

export type DashboardPartAvailability = (inputs: DashboardInputs, access: DashboardAccess) => boolean;

export interface ForecastLane {
	id: string;
	label: string;
	empty: string;
	legend: readonly ForecastLegendEntry[];
	read: (inputs: DashboardInputs) => ForecastLaneRead | null;
}

export interface DashboardBlock {
	id: string;
	component: Component<{ model: DashboardScreenModel }>;
	available?: DashboardPartAvailability;
}

export interface OnDutyBlock extends DashboardBlock {
	order: number;
}

export interface QuickAddDialogProps {
	model: DashboardScreenModel;
	access: DashboardAccess;
	updates: DashboardPageUpdates;
	onClose: () => void;
}

export interface QuickAddEntry {
	id: string;
	label: string;
	icon: Component;
	order: number;
	primary?: boolean;
	loadDialog: () => Promise<{ default: Component<QuickAddDialogProps> }>;
	available?: DashboardPartAvailability;
}

export interface SetupCheck {
	isNotSetUp: (inputs: DashboardInputs) => boolean;
	gap: string;
	fix: { label: string; href: (inputs: DashboardInputs) => string };
}

export interface SetupHint {
	feature: FeatureKey;
	message: string;
	fix: { label: string; href: string };
	turnOff: { label: string; href: string };
}

export interface DashboardSection {
	id: DashboardSectionId;
	feature: FeatureKey | null;
	available?: DashboardPartAvailability;
	setup: SetupCheck | null;
	needsYou: readonly NeedsYouSource[];
	needsYouLoad: ((inputs: DashboardInputs) => NeedsYouLoad | null) | null;
	readiness: ReadinessSource | null;
	quickAdd: readonly QuickAddEntry[];
	onDuty: readonly OnDutyBlock[];
	forecastLanes: readonly ForecastLane[];
}

export function dashboardSection(
	id: DashboardSectionId,
	parts: Partial<Omit<DashboardSection, 'id' | 'feature'>> = {}
): DashboardSection {
	return {
		id,
		feature: id === 'availability' || id === 'administration' ? null : id,
		setup: null,
		needsYou: [],
		needsYouLoad: null,
		readiness: null,
		quickAdd: [],
		onDuty: [],
		forecastLanes: [],
		...parts
	};
}

export function activeDashboardSections(
	sections: readonly DashboardSection[],
	disabledFeatures: readonly FeatureKey[]
): readonly DashboardSection[] {
	return sections.filter((entry) => entry.feature === null || !disabledFeatures.includes(entry.feature));
}

export interface DashboardSectionParts {
	needsYou: NeedsYouQueue;
	forecastLanes: readonly DashboardForecastLaneView[];
	quickAdd: readonly QuickAddEntry[];
	readinessColumns: readonly ReadinessColumn[];
	needsYouUnavailable: readonly string[];
	needsYouLoads: readonly NeedsYouLoad[];
	onDutyBlocks: readonly OnDutyBlock[];
	setupHints: readonly SetupHint[];
}

function setupHint(feature: FeatureKey, setup: SetupCheck, inputs: DashboardInputs): SetupHint {
	const { label } = FEATURE_SWITCHES[feature];
	return {
		feature,
		message: `${label} is on, but ${setup.gap}, so it isn't shown here.`,
		fix: { label: setup.fix.label, href: setup.fix.href(inputs) },
		turnOff: { label: `Turn off ${label.toLowerCase()}`, href: `/org/${inputs.page.orgId}/settings/features` }
	};
}

function permittedActions(items: readonly NeedsYouItem[], access: DashboardAccess): readonly NeedsYouItem[] {
	return items.map((item) =>
		item.action && !access.can(item.action.policy, item.action.resource) ? { ...item, action: null } : item
	);
}

export function composeDashboardSections(
	sections: readonly DashboardSection[],
	inputs: DashboardInputs,
	disabledFeatures: readonly FeatureKey[],
	access: DashboardAccess
): DashboardSectionParts {
	const checked = activeDashboardSections(sections, disabledFeatures)
		.filter((entry) => entry.available?.(inputs, access) ?? true)
		.map((entry) => ({
			entry,
			unset: entry.setup?.isNotSetUp(inputs) ?? false
		}));
	const active = checked.flatMap(({ entry, unset }) => (unset ? [] : [entry]));
	const readiness = active.flatMap((entry) => {
		const column = entry.readiness?.(inputs, access);
		return column ? [{ column, feedsNeedsYou: entry.needsYou.length > 0 }] : [];
	});
	return {
		needsYou: buildNeedsYouQueue(
			active.flatMap((entry) => entry.needsYou.map((source) => permittedActions(source(inputs), access)))
		),
		forecastLanes: active.flatMap((entry) =>
			entry.forecastLanes.flatMap((lane) => {
				const read = lane.read(inputs);
				if (!read) return [];
				return [
					{
						id: lane.id,
						label: lane.label,
						empty: lane.empty,
						legend: lane.legend,
						read:
							read.state === 'ready'
								? { state: 'ready' as const, marks: placeForecastLaneMarks(inputs.forecastDays, read.marks) }
								: read
					}
				];
			})
		),
		quickAdd: active
			.flatMap((entry) => entry.quickAdd)
			.filter((part) => part.available?.(inputs, access) ?? true)
			.sort((a, b) => a.order - b.order),
		readinessColumns: readiness.map(({ column }) => column),
		needsYouUnavailable: readiness.flatMap(({ column, feedsNeedsYou }) =>
			column.state === 'failed' && feedsNeedsYou ? [column.title] : []
		),
		needsYouLoads: [
			...readiness.flatMap(({ column, feedsNeedsYou }): NeedsYouLoad[] =>
				column.state === 'pending' && feedsNeedsYou
					? [{ label: column.title, state: 'pending', retry: (updates) => updates.refreshSummary() }]
					: []
			),
			...active.flatMap((entry) => {
				const load = entry.needsYouLoad?.(inputs);
				return load ? [load] : [];
			})
		],
		onDutyBlocks: active
			.flatMap((entry) => entry.onDuty)
			.filter((part) => part.available?.(inputs, access) ?? true)
			.sort((a, b) => a.order - b.order),
		setupHints: access.isPrivileged
			? checked.flatMap(({ entry, unset }) =>
					unset && entry.feature && entry.setup ? [setupHint(entry.feature, entry.setup, inputs)] : []
				)
			: []
	};
}
