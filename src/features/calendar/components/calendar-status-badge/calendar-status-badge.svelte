<script lang="ts">
	import type { HTMLAnchorAttributes } from 'svelte/elements';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import type { StatusType } from '$features/calendar/contracts';
	import type { WithElementRef } from '$lib/utils.js';

	let {
		statusType,
		children,
		...restProps
	}: WithElementRef<Omit<HTMLAnchorAttributes, 'style'>> & {
		statusType: Pick<StatusType, 'id' | 'name' | 'color' | 'textColor'>;
		children?: import('svelte').Snippet;
	} = $props();
</script>

<!-- The status colours are user picked, so they travel as custom properties and the wrapper paints the Badge. -->
<span
	class="contents [&>[data-slot=badge]]:bg-(--status-bg) [&>[data-slot=badge]]:text-(--status-fg)"
	style:--status-bg={statusType.color}
	style:--status-fg={statusType.textColor}
>
	<Badge {...restProps}>
		{@render children?.()}
	</Badge>
</span>
