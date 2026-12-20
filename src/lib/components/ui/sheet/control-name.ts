import { listboxName } from '$lib/components/ui/select/index.js';

/** The visible words that name a control, to head the sheet it opens. */
export function controlName(control: HTMLElement | null | undefined, fallback: string): string {
	const name: { 'aria-label'?: string; 'aria-labelledby'?: string } = listboxName(control ?? null);
	if (name['aria-label']) return name['aria-label'];
	const ids = name['aria-labelledby']?.split(' ') ?? [];
	return (
		ids
			.map((id) => document.getElementById(id)?.textContent.trim())
			.filter(Boolean)
			.join(' ') || fallback
	);
}
