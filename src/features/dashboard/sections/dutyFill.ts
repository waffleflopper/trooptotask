import { indexAssignmentsBySlot, openAssignmentDates, takesDutyOn, type AssignmentType } from '$features/calendar';
import { toDayNumber } from '$lib/utils/dayNumber';
import type { DashboardInputs } from './dashboardInputs';

export const DUTY_FILL_DAYS = 7;

export function openDutyDates(inputs: DashboardInputs, type: AssignmentType): string[] {
	const holidays = new Set(inputs.specialDays.map((day) => toDayNumber(day.date)));
	const dutyDays = inputs.forecastDays.filter((date) => takesDutyOn(type, toDayNumber(date), holidays));
	return openAssignmentDates(indexAssignmentsBySlot(inputs.assignments), type.id, dutyDays);
}
