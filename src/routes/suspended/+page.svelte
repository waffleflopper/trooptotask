<script lang="ts">
	import { resolve } from '$app/paths';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import { SUPPORT_EMAIL } from '$lib/domain/supportContact';
</script>

<svelte:head>
	<title>Account Suspended - Troop to Task</title>
</svelte:head>

<main class="flex min-h-screen items-center justify-center bg-background p-4 sm:p-6">
	<Card.Root class="w-full max-w-120">
		<Card.Header>
			<p class="eyebrow font-semibold text-accent-text">Access Restricted</p>
			<h1 class="font-heading text-3xl leading-none font-extrabold text-destructive uppercase sm:text-display">
				Account Suspended
			</h1>
		</Card.Header>
		<Card.Content>
			<div class="flex flex-col gap-4">
				<p class="text-sm leading-relaxed text-muted-foreground">
					This account is currently suspended. If you believe that is incorrect, contact support so we can review it.
				</p>
				<div class="flex flex-col gap-2 rounded-md border bg-muted/70 p-4">
					<p class="eyebrow font-semibold text-accent-text">Support</p>
					<p class="text-sm font-semibold text-foreground">{SUPPORT_EMAIL}</p>
				</div>
				<form method="POST" action={resolve('/auth/logout')}>
					<Button type="submit" variant="outline">Sign out</Button>
				</form>
			</div>
		</Card.Content>
	</Card.Root>
</main>
