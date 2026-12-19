<script lang="ts">
	import { resolve } from '$app/paths';
	import { cn } from '$lib/utils';
	import { Button } from '$lib/components/ui/button';
	import { monoLabel, pageGutter } from './layout';

	interface Props {
		signedIn?: boolean;
		active?: 'about' | 'security';
	}

	let { signedIn = false, active }: Props = $props();

	const links = $derived([
		{ label: 'Platform', href: resolve('/#platform'), current: false },
		{ label: "What's next", href: resolve('/#whats-next'), current: false },
		{ label: 'Security', href: resolve('/security'), current: active === 'security' },
		{ label: 'FAQ', href: resolve('/#faq'), current: false },
		{ label: 'About', href: resolve('/about'), current: active === 'about' }
	]);

	const linkClass =
		'no-underline transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring max-sm:tracking-widest';
</script>

<nav aria-label="Primary" data-theme="dark" data-dark-top class="sticky top-0 z-100 max-md:pt-safe">
	<div class={pageGutter}>
		<div class="flex h-20 items-center justify-between gap-4 border-b border-border sm:gap-6">
			<div class="flex items-center gap-14">
				<a
					href={resolve('/')}
					class="font-heading text-xl leading-5.5 font-bold tracking-wide text-foreground uppercase no-underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
					>TroopToTask</a
				>
				<ul class="m-0 flex list-none gap-6 p-0 max-[900px]:hidden xl:gap-8">
					{#each links as link (link.label)}
						<li class="flex">
							<a
								href={link.href}
								aria-current={link.current ? 'page' : undefined}
								class={cn(
									monoLabel,
									linkClass,
									link.current ? 'text-accent-text' : 'text-muted-foreground hover:text-foreground'
								)}>{link.label}</a
							>
						</li>
					{/each}
				</ul>
			</div>

			<div class="flex shrink-0 items-center gap-4 sm:gap-6">
				{#if signedIn}
					<Button href={resolve('/dashboard?show=all')} variant="accent" size="lg">Dashboard</Button>
				{:else}
					<a href={resolve('/auth/login')} class={cn(monoLabel, linkClass, 'text-foreground hover:text-accent-text')}
						>Sign In</a
					>
					<Button href={resolve('/auth/request-access')} variant="accent" size="lg">Request Access</Button>
				{/if}
			</div>
		</div>
	</div>
</nav>
