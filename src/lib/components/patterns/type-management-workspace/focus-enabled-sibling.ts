import { tick } from 'svelte';

export async function focusEnabledSibling(pressed: HTMLElement) {
	await tick();
	if (!pressed.matches(':disabled')) return;
	pressed.parentElement?.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
}
