<script lang="ts">
	import type { Snippet } from 'svelte';
	import * as Alert from '$lib/components/ui/alert';
	import type { Announcement } from '../contracts';

	let {
		announcement,
		action,
		below,
		preview = false
	}: {
		announcement: Announcement;
		action?: Snippet;
		below?: Snippet;
		preview?: boolean;
	} = $props();

	const variant = $derived(announcement.type === 'maintenance' ? 'destructive' : announcement.type);
</script>

<div class="mx-auto grid w-full max-w-420 gap-2 px-4 py-2 sm:px-6">
	<Alert.Root {variant} role={preview ? undefined : 'alert'}>
		<div class="flex flex-wrap items-start gap-3 sm:flex-nowrap sm:items-center">
			<div class="min-w-0 flex-1 text-sm leading-6">
				<Alert.Title class="inline">
					{announcement.title}
				</Alert.Title>
				<span class="mx-1 text-muted-foreground">-</span>
				<Alert.Description class="inline">
					{announcement.message}
				</Alert.Description>
			</div>
			{@render action?.()}
		</div>
	</Alert.Root>
	{@render below?.()}
</div>
