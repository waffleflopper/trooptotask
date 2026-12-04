import { availabilityStore } from '../stores/availability.svelte';

export function heldAvailabilityIds(): string[] {
	return availabilityStore.items.map(({ id }) => id);
}
