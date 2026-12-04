import { dutyPickerOptions, type DutyPickerInput, type DutyPickerOption } from './dutyPickerOptions';

export interface DutyFillInput extends Omit<
	DutyPickerInput,
	'dateKey' | 'currentAssigneeId' | 'roster' | 'unreadRoster'
> {
	dates: readonly string[];
	picks: ReadonlyMap<string, string>;
}

export interface DutyFillSlot {
	date: string;
	options: DutyPickerOption[];
	choice: DutyPickerOption | null;
	picked: boolean;
}

export function isFreeForDuty(option: DutyPickerOption): boolean {
	return option.kind === 'group' || option.unavailable === undefined;
}

export function planDutyFill(input: DutyFillInput): DutyFillSlot[] {
	const { dates, picks, ...pickerInput } = input;
	const taken = new Set(picks.values());
	return dates.map((date) => {
		const options = dutyPickerOptions({ ...pickerInput, dateKey: date });
		const pickedId = picks.get(date);
		const choice =
			pickedId === undefined
				? (options.find((option) => isFreeForDuty(option) && !taken.has(option.id)) ?? null)
				: (options.find((option) => option.id === pickedId) ?? null);
		if (choice) taken.add(choice.id);
		return {
			date,
			options: options.map((option) => ({ ...option, current: option.id === choice?.id })),
			choice,
			picked: pickedId !== undefined
		};
	});
}
