<script lang="ts">
	import { cn } from '$lib/utils';

	interface Props {
		class?: string;
		hideSubtitleOnMobile?: boolean;
		variant?: 'default' | 'platform';
	}

	let { class: className, hideSubtitleOnMobile = false, variant = 'default' }: Props = $props();

	const subtitleTone = {
		default: 'text-muted-foreground',
		platform: 'text-accent-text'
	} as const;
</script>

<div class={className}>
	<div class="font-heading text-xl leading-none font-extrabold tracking-wide max-sm:text-xl">
		Troop<span class="text-accent">To</span>Task
	</div>
	<div
		class={cn(
			'mt-1 eyebrow',
			subtitleTone[variant],
			hideSubtitleOnMobile && 'max-sm:hidden'
		)}
	>
		{variant === 'platform' ? 'Platform' : 'Unit Readiness Platform'}
	</div>
</div>
