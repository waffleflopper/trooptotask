import { dailyAssignmentsStore } from './dailyAssignments.svelte';
import { specialDaysStore } from './specialDays.svelte';
import { statusTypesStore } from './statusTypes.svelte';

export function calendarSettingsSaving(): boolean {
	return (
		statusTypesStore.busy || statusTypesStore.orderBusy || dailyAssignmentsStore.typesBusy || specialDaysStore.busy
	);
}
