<script lang="ts">
	import { untrack, type Snippet } from 'svelte';
	import type { Attachment } from 'svelte/attachments';
	import type { HTMLAttributes } from 'svelte/elements';
	import { IsShortTouch } from '$lib/hooks/is-mobile.svelte';

	type Props = Omit<HTMLAttributes<HTMLDivElement>, 'children'> & {
		children: Snippet;
		/** The room the controls need, in rem so larger text asks for more. The host goes on its own line below that. */
		needsRem: number;
		/**
		 * For controls that need a lot of room: the server cannot measure the header, so until the browser has, the
		 * host takes the header on screens wide enough for it with a notch on each side and the page's own line below.
		 */
		guess?: boolean;
	};

	let { children, needsRem, guess = false, ...rest }: Props = $props();

	const shortTouch = new IsShortTouch();
	let mode = $state<'header' | 'line' | 'auto'>(untrack(() => (guess ? 'auto' : 'header')));
	let left = $state<number | null>(null);
	let right = $state<number | null>(null);

	// Only the width of the header's empty part decides. The header itself reports it, since the notch, the rail and the
	// search and bell buttons all take some. The element stays where the page put it; only the CSS that places it changes.
	const place: Attachment = () => {
		if (!shortTouch.current) return;
		const slot = document.querySelector<HTMLElement>('[data-pinned-header] [data-phone-page-header]');
		const header = slot?.closest<HTMLElement>('[data-pinned-header]');
		if (!slot || !header) return;
		const measure = () => {
			const room = slot.getBoundingClientRect();
			const edge = header.getBoundingClientRect();
			const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
			mode = room.width >= needsRem * rem ? 'header' : 'line';
			left = room.left - edge.left;
			right = edge.right - room.right;
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(slot);
		return () => observer.disconnect();
	};
</script>

<div
	{...rest}
	data-header-toolbar={mode}
	style:--header-toolbar-left={left === null ? undefined : `${left}px`}
	style:--header-toolbar-right={right === null ? undefined : `${right}px`}
	{@attach place}
>
	{@render children()}
</div>
