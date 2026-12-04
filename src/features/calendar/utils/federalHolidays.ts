import type { SpecialDay } from '$features/calendar/contracts';
import { formatDate } from '$lib/utils/dates';

function getNthWeekdayOfMonth(year: number, month: number, weekday: number, n: number): Date {
	const firstOfMonth = new Date(year, month, 1);
	const firstWeekday = firstOfMonth.getDay();
	let dayOffset = weekday - firstWeekday;
	if (dayOffset < 0) dayOffset += 7;
	const date = 1 + dayOffset + (n - 1) * 7;
	return new Date(year, month, date);
}

function getLastWeekdayOfMonth(year: number, month: number, weekday: number): Date {
	const lastOfMonth = new Date(year, month + 1, 0);
	const lastWeekday = lastOfMonth.getDay();
	let dayOffset = lastWeekday - weekday;
	if (dayOffset < 0) dayOffset += 7;
	return new Date(year, month + 1, -dayOffset);
}

function getObservedDate(date: Date): Date {
	const day = date.getDay();
	if (day === 0) {
		return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
	} else if (day === 6) {
		return new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1);
	}
	return date;
}

const JANUARY = 0;
const FEBRUARY = 1;
const MAY = 4;
const JUNE = 5;
const JULY = 6;
const SEPTEMBER = 8;
const OCTOBER = 9;
const NOVEMBER = 10;
const DECEMBER = 11;
const MONDAY = 1;
const THURSDAY = 4;

type HolidayRule = { slug: string; name: string; month: number } & (
	| { day: number }
	| { weekday: number; nth: number | 'last' }
);

const FEDERAL_HOLIDAY_RULES: readonly HolidayRule[] = [
	{ slug: 'new-years', name: "New Year's Day", month: JANUARY, day: 1 },
	{ slug: 'mlk-day', name: 'Martin Luther King Jr. Day', month: JANUARY, weekday: MONDAY, nth: 3 },
	{ slug: 'presidents-day', name: 'Presidents Day', month: FEBRUARY, weekday: MONDAY, nth: 3 },
	{ slug: 'memorial-day', name: 'Memorial Day', month: MAY, weekday: MONDAY, nth: 'last' },
	{ slug: 'juneteenth', name: 'Juneteenth', month: JUNE, day: 19 },
	{ slug: 'independence-day', name: 'Independence Day', month: JULY, day: 4 },
	{ slug: 'labor-day', name: 'Labor Day', month: SEPTEMBER, weekday: MONDAY, nth: 1 },
	{ slug: 'columbus-day', name: 'Columbus Day', month: OCTOBER, weekday: MONDAY, nth: 2 },
	{ slug: 'veterans-day', name: 'Veterans Day', month: NOVEMBER, day: 11 },
	{ slug: 'thanksgiving', name: 'Thanksgiving Day', month: NOVEMBER, weekday: THURSDAY, nth: 4 },
	{ slug: 'christmas', name: 'Christmas Day', month: DECEMBER, day: 25 }
];

function holidayDate(year: number, rule: HolidayRule): Date {
	if ('day' in rule) return getObservedDate(new Date(year, rule.month, rule.day));
	if (rule.nth === 'last') return getLastWeekdayOfMonth(year, rule.month, rule.weekday);
	return getNthWeekdayOfMonth(year, rule.month, rule.weekday, rule.nth);
}

export function getFederalHolidays(year: number): SpecialDay[] {
	return FEDERAL_HOLIDAY_RULES.map((rule) => ({
		id: `${rule.slug}-${year}`,
		date: formatDate(holidayDate(year, rule)),
		name: rule.name,
		type: 'federal-holiday'
	}));
}

export function getDefaultFederalHolidays(): SpecialDay[] {
	const currentYear = new Date().getFullYear();
	return [
		...getFederalHolidays(currentYear - 1),
		...getFederalHolidays(currentYear),
		...getFederalHolidays(currentYear + 1),
		...getFederalHolidays(currentYear + 2)
	];
}
