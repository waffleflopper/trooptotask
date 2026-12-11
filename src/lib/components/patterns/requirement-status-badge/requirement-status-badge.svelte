<script lang="ts" module>
	import type { BadgeVariant } from '$lib/components/ui/badge/index.js';

	export type RequirementStatus =
		| 'current'
		| 'expiring-soon'
		| 'expiring'
		| 'expired'
		| 'missing'
		| 'not-required'
		| 'exempt';

	type RequirementStatusVisual = {
		label: string;
		variant: BadgeVariant;
	};

	export const requirementStatusVisuals: Record<RequirementStatus, RequirementStatusVisual> = {
		current: { label: 'Current', variant: 'success' },
		'expiring-soon': { label: 'Expiring Soon', variant: 'warning' },
		expiring: { label: 'Expiring', variant: 'expiring' },
		expired: { label: 'Expired', variant: 'danger' },
		missing: { label: 'Missing', variant: 'secondary' },
		'not-required': { label: 'Not Required', variant: 'outline' },
		exempt: { label: 'Exempt', variant: 'info' }
	};
</script>

<script lang="ts">
	import type { HTMLAnchorAttributes } from 'svelte/elements';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import type { WithElementRef } from '$lib/utils.js';

	let {
		status,
		label,
		class: className,
		...restProps
	}: WithElementRef<HTMLAnchorAttributes> & {
		status: RequirementStatus;
		label?: string;
	} = $props();

	const visual = $derived(requirementStatusVisuals[status]);
</script>

<Badge variant={visual.variant} class={className} {...restProps}>
	{label ?? visual.label}
</Badge>
