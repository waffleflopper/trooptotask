export type CalendarDayTone = 'weekend' | 'holiday' | 'onboarding' | 'today';
export type CalendarDayMark = 'none' | 'today';

interface DayFlags {
	readonly weekend?: boolean;
	readonly holiday?: boolean;
	readonly onboarding?: boolean;
	readonly today?: boolean;
}

/** The one shading a day column shows. Today wins over onboarding, which wins over a holiday, which wins over a weekend. */
export function dayTone({ weekend, holiday, onboarding, today }: DayFlags): CalendarDayTone | undefined {
	if (today) return 'today';
	if (onboarding) return 'onboarding';
	if (holiday) return 'holiday';
	if (weekend) return 'weekend';
	return undefined;
}
