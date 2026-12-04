import { CalendarDate, toZoned } from '@internationalized/date';

export function formatDisplayDate(dateStr: string | null): string {
	if (!dateStr) return '-';
	// Append T00:00:00 so date-only strings parse as local time, not UTC
	const d = dateStr.includes('T') ? new Date(dateStr) : new Date(dateStr + 'T00:00:00');
	return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function formatDisplayDateTime(dateStr: string | null): string {
	if (!dateStr) return '-';
	return new Date(dateStr).toLocaleDateString('en-US', {
		month: 'short',
		day: 'numeric',
		year: 'numeric',
		hour: '2-digit',
		minute: '2-digit'
	});
}

export function formatDayOffset(days: number): string {
	if (days === 0) return 'today';
	if (days === 1) return 'tomorrow';
	if (days === -1) return 'yesterday';
	return days > 0 ? `in ${days} days` : `${-days} days ago`;
}

export function formatRelativeDate(dateStr: string): string {
	const date = new Date(dateStr);
	const diffDays = calendarDayDiff(new Date(), date);
	if (Math.abs(diffDays) < 7) return formatDayOffset(diffDays);
	return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function calendarDayDiff(from: Date, to: Date): number {
	const day = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
	return Math.round((day(to) - day(from)) / 86_400_000);
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatDayMonth(dateOnly: string): string {
	const [, month, day] = dateOnly.slice(0, 10).split('-');
	return `${Number(day)} ${SHORT_MONTHS[Number(month) - 1]}`;
}

export function formatWeekdayDay(dateOnly: string): string {
	return `${getDayName(parseDate(dateOnly))} ${Number(dateOnly.slice(8, 10))}`;
}

export function formatWeekdayDayMonth(dateOnly: string): string {
	return `${getDayName(parseDate(dateOnly))} ${formatDayMonth(dateOnly)}`;
}

export function formatDayMonthYear(dateOnly: string): string {
	return `${formatDayMonth(dateOnly)} ${dateOnly.slice(0, 4)}`;
}

export function formatDayMonthShortYear(dateOnly: string): string {
	return `${formatDayMonth(dateOnly).padStart(6, '0')} ${dateOnly.slice(2, 4)}`;
}

export function formatDate(date: Date): string {
	const year = date.getFullYear();
	const month = String(date.getMonth() + 1).padStart(2, '0');
	const day = String(date.getDate()).padStart(2, '0');
	return `${year}-${month}-${day}`;
}

export function formatToday(date = new Date()): string {
	return formatDate(date);
}

const TIME_ZONE_PATTERN = /^[A-Za-z][A-Za-z0-9_+\-/]*$/;

export function isTimeZone(value: unknown): value is string {
	if (typeof value !== 'string' || value.length > 64 || !TIME_ZONE_PATTERN.test(value)) return false;
	try {
		new Intl.DateTimeFormat('en-US', { timeZone: value });
		return true;
	} catch {
		return false;
	}
}

export function localDateIn(timeZone: string, now: Date): string {
	const parts = new Intl.DateTimeFormat('en-US', {
		timeZone,
		year: 'numeric',
		month: '2-digit',
		day: '2-digit'
	}).formatToParts(now);
	const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? '';
	return `${part('year')}-${part('month')}-${part('day')}`;
}

/** The instant the "YYYY-MM-DD" day began in `timeZone`. A skipped midnight starts it at the first local time that exists. */
export function startOfDayIn(timeZone: string, day: string): Date {
	const [year, month, date] = day.split('-').map(Number);
	return toZoned(new CalendarDate(year, month, date), timeZone, 'compatible').toDate();
}

export function startOfNextDayIn(timeZone: string, day: string): Date {
	const [year, month, date] = day.split('-').map(Number);
	return toZoned(new CalendarDate(year, month, date).add({ days: 1 }), timeZone, 'compatible').toDate();
}

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isDateOnly(value: unknown): value is string {
	if (typeof value !== 'string') return false;
	const match = DATE_ONLY_PATTERN.exec(value);
	if (!match) return false;
	const [year, month, day] = match.slice(1).map(Number);
	if (year < 1000 || month < 1 || month > 12 || day < 1) return false;
	const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
	const daysInMonth = month === 2 ? (leapYear ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;
	return day <= daysInMonth;
}

export function parseDate(dateString: string): Date {
	const [year, month, day] = dateString.split('-').map(Number);
	return new Date(year, month - 1, day);
}

export function getMonthDates(year: number, month: number): Date[] {
	const dates: Date[] = [];
	const lastDay = new Date(year, month + 1, 0);

	for (let day = 1; day <= lastDay.getDate(); day++) {
		dates.push(new Date(year, month, day));
	}

	return dates;
}

export function isWeekend(date: Date): boolean {
	const day = date.getDay();
	return day === 0 || day === 6;
}

export function isSameDay(date1: Date, date2: Date): boolean {
	return (
		date1.getFullYear() === date2.getFullYear() &&
		date1.getMonth() === date2.getMonth() &&
		date1.getDate() === date2.getDate()
	);
}

export function isToday(date: Date): boolean {
	return isSameDay(date, new Date());
}

export function getMonthName(month: number): string {
	const months = [
		'January',
		'February',
		'March',
		'April',
		'May',
		'June',
		'July',
		'August',
		'September',
		'October',
		'November',
		'December'
	];
	return months[month];
}

export function getDayName(date: Date, short = true): string {
	const days = short
		? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
		: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
	return days[date.getDay()];
}

export function addMonths(date: Date, months: number): Date {
	const result = new Date(date);
	result.setMonth(result.getMonth() + months);
	return result;
}

export function addMonthsClamped(date: Date, months: number): Date {
	const year = date.getFullYear();
	const month = date.getMonth();
	const day = date.getDate();
	const targetMonthIndex = month + months;
	const targetYear = year + Math.floor(targetMonthIndex / 12);
	const normalizedMonth = ((targetMonthIndex % 12) + 12) % 12;
	const lastDayOfTargetMonth = new Date(targetYear, normalizedMonth + 1, 0).getDate();

	return new Date(targetYear, normalizedMonth, Math.min(day, lastDayOfTargetMonth));
}

export function startOfMonth(date: Date): Date {
	return new Date(date.getFullYear(), date.getMonth(), 1);
}

export function endOfMonth(date: Date): Date {
	return new Date(date.getFullYear(), date.getMonth() + 1, 0);
}
