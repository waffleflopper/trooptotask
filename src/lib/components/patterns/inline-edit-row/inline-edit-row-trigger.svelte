<script lang="ts">
	import { Button, type ButtonProps } from '$lib/components/ui/button';

	interface Props extends Pick<ButtonProps, 'onclick' | 'children'> {
		struck?: boolean;
		ref?: HTMLElement | null;
	}

	let { struck = false, ref = $bindable(null), onclick, children }: Props = $props();
</script>

<Button
	bind:ref
	type="button"
	variant="ghost"
	size="none"
	class="h-auto min-w-0 justify-start text-left whitespace-pre-wrap wrap-anywhere"
	{onclick}
>
	<span class={struck ? 'text-muted-foreground line-through' : undefined}>{@render children?.()}</span>
</Button>
