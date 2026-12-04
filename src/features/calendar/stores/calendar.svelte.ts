import { getMonthDates } from '$lib/utils/dates';
import { buildCalendarAnchorCookie, readCalendarAnchorCookie } from '../utils/calendarAnchorDate';
import { weekDates } from '../utils/calendarRange';

function firstOfMonth(date: Date): Date {
	return new Date(date.getFullYear(), date.getMonth(), 1);
}

function dayOf(date: Date): Date {
	return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

const hasDocument = () => typeof document !== 'undefined';

function initialFocusDay(): Date {
	const today = dayOf(new Date());
	const remembered = hasDocument() ? readCalendarAnchorCookie(document.cookie) : null;
	if (!remembered || isSameMonth(remembered, today)) return today;
	return firstOfMonth(remembered);
}

function isSameMonth(a: Date, b: Date): boolean {
	return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth();
}

class CalendarStore {
	#focusDay = $state(initialFocusDay());
	readonly #monthIndex = $derived(this.#focusDay.getFullYear() * 12 + this.#focusDay.getMonth());
	readonly #currentDate = $derived(new Date(Math.floor(this.#monthIndex / 12), this.#monthIndex % 12, 1));
	readonly #dates = $derived(getMonthDates(this.#currentDate.getFullYear(), this.#currentDate.getMonth()));
	readonly #weekDates = $derived(weekDates(this.#focusDay));

	get focusDay() {
		return this.#focusDay;
	}

	get currentDate() {
		return this.#currentDate;
	}

	get year() {
		return this.#currentDate.getFullYear();
	}

	get month() {
		return this.#currentDate.getMonth();
	}

	get dates() {
		return this.#dates;
	}

	get weekDates() {
		return this.#weekDates;
	}

	goToDay(date: Date) {
		this.#focusDay = dayOf(date);
		if (hasDocument()) document.cookie = buildCalendarAnchorCookie(firstOfMonth(this.#focusDay));
	}

	goToMonth(year: number, month: number) {
		this.goToDay(new Date(year, month, 1));
	}
}

export const calendarStore = new CalendarStore();
