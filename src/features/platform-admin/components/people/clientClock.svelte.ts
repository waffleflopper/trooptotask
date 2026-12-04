import { onMount } from 'svelte';
import { SvelteDate } from 'svelte/reactivity';

export function createClientClock() {
	let now = $state<SvelteDate | null>(null);
	onMount(() => {
		now = new SvelteDate();
	});
	return {
		get now() {
			return now;
		}
	};
}
