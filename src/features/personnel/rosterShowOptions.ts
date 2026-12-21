import type { ToolbarOption } from '$lib/components/patterns/workspace-toolbar';
import { parseRosterFilter, serializeRosterFilter } from './rosterFilter';
import type { RosterChip, RosterFilter, RosterStatusType, SummaryState } from './rosterSignals';

export const ROSTER_CHIP_LABELS: Record<RosterChip, string> = {
	expired: 'Expired or missing',
	expiring: 'Expiring ≤ 30d',
	'follow-ups': 'Overdue follow-ups',
	'not-present': 'Not present',
	losses: 'ETS/PCS ≤ 90d',
	counseling: 'Counseling due'
};

/** The choice for no filter. Its value is the empty string, which `parseRosterFilter` reads as no filter. */
export const ROSTER_SHOW_EVERYONE = '';

/**
 * The Show menu of a phone on its side: the present count and status counts above the roster, and the filter chips
 * below it, as one list of single choices. The roster takes one filter at a time, so one list is enough. Every value
 * is what `serializeRosterFilter` writes for that filter, so a choice and the `show` address parameter agree.
 * Returns null where there is nothing to choose, as the strip and the chips would show nothing.
 */
export function rosterShowOptions(input: {
	activeCount: number;
	summary: SummaryState;
	filter: RosterFilter | null;
	statusTypes: readonly RosterStatusType[];
	canViewAvailability: boolean;
	/** The chips the signals will bring, so the menu is there, with its first choice, while they load. */
	expectedChipCount: number;
}): ToolbarOption[] | null {
	const { summary, filter } = input;
	const ready = summary.kind === 'ready' ? summary.value : null;
	const presence = input.canViewAvailability && ready?.presence.kind === 'known' ? ready.presence.value : null;
	const choices: { filter: RosterFilter; label: string; count: number }[] = [];
	if (presence) {
		choices.push({ filter: { kind: 'present' }, label: 'Present', count: presence.present });
		for (const { type, count } of presence.byStatus) {
			choices.push({ filter: { kind: 'status', statusTypeId: type.id }, label: type.name, count });
		}
	}
	for (const { chip, people } of ready?.chips ?? []) {
		choices.push({ filter: { kind: 'chip', chip }, label: ROSTER_CHIP_LABELS[chip], count: people });
	}

	const loading = summary.kind === 'pending' && (input.canViewAvailability || input.expectedChipCount > 0);
	const options: ToolbarOption[] = [{ value: ROSTER_SHOW_EVERYONE, label: `Everyone ${input.activeCount}` }];
	for (const choice of choices) {
		const value = serializeRosterFilter(choice.filter);
		options.push({
			value,
			label: `${choice.label} ${choice.count}`,
			disabled: choice.count === 0 && value !== (filter ? serializeRosterFilter(filter) : null)
		});
	}
	if (filter) {
		const value = serializeRosterFilter(filter);
		// A filter from the address that its counts have not arrived for, or whose count is no longer listed, still shows.
		if (!options.some((option) => option.value === value))
			options.push({ value, label: labelOf(filter, input, ready !== null) });
	}
	return options.length > 1 || loading ? options : null;
}

function labelOf(filter: RosterFilter, input: { statusTypes: readonly RosterStatusType[] }, counted: boolean): string {
	const name =
		filter.kind === 'chip'
			? ROSTER_CHIP_LABELS[filter.chip]
			: filter.kind === 'present'
				? 'Present'
				: (input.statusTypes.find((type) => type.id === filter.statusTypeId)?.name ?? 'Status');
	return counted ? `${name} 0` : name;
}

/** The roster filter a Show choice stands for. */
export function rosterFilterOfChoice(value: string): RosterFilter | null {
	return parseRosterFilter(value || null);
}
