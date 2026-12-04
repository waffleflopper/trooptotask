import { availabilityStore } from '../stores/availability.svelte';

/** The IDs of the availability rows the Calendar's store holds, for route tests that cannot reach the store. */
export function heldAvailabilityIds(): string[] {
	return availabilityStore.items.map(({ id }) => id);
}
