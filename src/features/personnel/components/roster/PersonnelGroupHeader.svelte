<script lang="ts">
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import EllipsisIcon from '@lucide/svelte/icons/ellipsis';
	import PinIcon from '@lucide/svelte/icons/pin';
	import { ProportionBar } from '$lib/components/patterns/proportion-bar';
	import { Button } from '$lib/components/ui/button';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { Toggle } from '$lib/components/ui/toggle';
	import { SelectionCheckbox, type GroupHeaderContext } from '$lib/components/ui/data-table';
	import type { PersonnelPageContext } from '../../contexts/PersonnelPageContext.svelte';
	import type { Personnel } from '../../personnel.types';
	import type { CheckState } from './rosterSelection.svelte';

	interface Props {
		group: GroupHeaderContext;
		level?: number;
		name?: string;
		people: readonly Personnel[];
		ctx: PersonnelPageContext;
		pinned: boolean;
		unassigned: boolean;
		onTogglePin: ((groupId: string) => void) | null;
		selection: { state: CheckState; set: (selected: boolean) => void } | null;
		onNoteToEveryone: (() => void) | null;
	}

	let {
		group,
		level = 0,
		name = group.label,
		people,
		ctx,
		pinned,
		unassigned,
		onTogglePin,
		selection,
		onNoteToEveryone
	}: Props = $props();

	const sub = $derived(level > 0);

	const summary = $derived(ctx.summarizeSignals(people));
	const presence = $derived(
		summary.kind === 'ready' && summary.value.presence.kind === 'known' ? summary.value.presence.value : null
	);
	const attention = $derived(
		summary.kind === 'ready' && summary.value.attention.kind === 'known' ? summary.value.attention.value : null
	);
	const groupId = $derived(unassigned ? null : group.key);
	const canEditGroup = $derived(groupId !== null && ctx.canManageGroups);
	const hasMenu = $derived(!unassigned && (canEditGroup || onNoteToEveryone !== null || onTogglePin !== null));
	const segments = $derived(
		presence
			? [
					{ key: 'present', label: 'present', count: presence.present, color: 'var(--color-success)' },
					...presence.byStatus.map(({ type, count }) => ({
						key: type.id,
						label: type.name,
						count,
						color: type.color
					}))
				]
			: []
	);
</script>

<div
	class="flex w-full min-w-0 flex-wrap items-center gap-x-3 gap-y-1 short-touch:@min-[35rem]/data-table:-my-2 short-touch:@min-[35rem]/data-table:flex-nowrap"
	data-roster-group={group.key}
	data-band-level={level}
>
	<div
		class="flex min-w-0 flex-1 items-center gap-1 @3xl/data-table:flex-auto short-touch:@min-[35rem]/data-table:flex-1!"
	>
		{#if selection}
			<span class="-ml-1 inline-flex w-6 pointer-coarse:w-7 shrink-0">
				<SelectionCheckbox
					checked={selection.state === 'all'}
					indeterminate={selection.state === 'some'}
					ariaLabel="Select everyone in {group.label}"
					onCheckedChange={(checked) => selection.set(checked)}
				/>
			</span>
		{/if}
		{#if sub}
			<span
				class="w-(--spacer-width) shrink-0"
				style:--spacer-width="{(onTogglePin === null ? 0 : 32) + 16 * level}px"
				aria-hidden="true"
			></span>
		{:else if onTogglePin && unassigned}
			<span class="w-8 shrink-0" aria-hidden="true"></span>
		{:else if onTogglePin}
			<Toggle
				pressed={pinned}
				size="sm"
				class="shrink-0"
				data-pin-group={group.key}
				onPressedChange={() => onTogglePin(group.key)}
				title={pinned ? 'Unpin group' : 'Pin group to top'}
				aria-label={pinned ? `Unpin ${group.label}` : `Pin ${group.label}`}
			>
				<PinIcon class={pinned ? 'fill-accent text-accent' : 'text-chart-5'} aria-hidden="true" />
			</Toggle>
		{/if}
		<Button
			type="button"
			variant="ghost"
			class={['min-w-0 shrink', sub && (level === 1 ? 'h-4.5' : 'h-3.5')]}
			onclick={group.toggle}
			aria-expanded={!group.collapsed}
			aria-label={`${group.collapsed ? 'Expand' : 'Collapse'} ${group.label}`}
		>
			<ChevronDownIcon
				class={[sub ? 'size-2.75 text-muted-foreground' : 'size-3', 'shrink-0', group.collapsed && '-rotate-90']}
				aria-hidden="true"
			/>
			<span
				class={[
					'truncate font-heading uppercase',
					sub ? 'text-sm leading-5 font-semibold tracking-wide' : 'text-xl leading-6 font-bold'
				]}
				title={name}>{name}</span
			>
		</Button>
		<span class="shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
			<span aria-hidden="true">{people.length}</span>
			<span class="sr-only">{people.length} {people.length === 1 ? 'person' : 'people'}</span>
		</span>
	</div>

	<div class="flex shrink-0 items-center gap-3 @3xl/data-table:ml-auto @max-3xl/data-table:contents">
		<div
			class="flex shrink-0 items-center gap-3 @max-3xl/data-table:order-last @max-3xl/data-table:w-full @max-3xl/data-table:shrink @max-3xl/data-table:flex-wrap @max-3xl/data-table:pl-1.5 short-touch:@min-[35rem]/data-table:order-none! short-touch:@min-[35rem]/data-table:w-auto! short-touch:@min-[35rem]/data-table:shrink-0! short-touch:@min-[35rem]/data-table:flex-nowrap! short-touch:@min-[35rem]/data-table:pl-0!"
		>
			<div
				class={[
					'flex min-w-0 items-center gap-2.5 @3xl/data-table:w-60 @3xl/data-table:shrink-0 short-touch:@min-[35rem]/data-table:w-auto!',
					sub ? 'h-4' : 'h-5'
				]}
			>
				{#if summary.kind === 'pending'}
					<Skeleton class="h-1.5 w-20 shrink-0 @3xl/data-table:w-30" />
					<Skeleton class="h-3.5 w-24" />
				{:else if presence}
					<ProportionBar
						label="Strength today"
						{segments}
						size={sub ? 'compact' : 'default'}
						class="w-20 @3xl/data-table:w-30 short-touch:@min-[35rem]/data-table:hidden"
					/>
					<span class={['truncate', sub ? 'text-xs text-muted-foreground' : 'text-sm leading-4.5']}
						>{presence.present} of {presence.statusRead} present</span
					>
				{/if}
			</div>
			<div
				class="flex h-5 shrink-0 items-center font-mono text-xs whitespace-nowrap @3xl/data-table:w-[calc(min(22rem,35cqw)-2rem)] short-touch:@min-[35rem]/data-table:w-auto!"
			>
				{#if unassigned && ctx.canManageGroups}
					<button
						type="button"
						class="relative rounded-xs underline underline-offset-2 hover:text-accent-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:after:absolute pointer-coarse:after:-inset-x-2 pointer-coarse:after:-inset-y-3.5"
						onclick={() => ctx.openGroupEditor(null)}>Assign a Group</button
					>
				{:else if summary.kind === 'pending'}
					<Skeleton class="h-3 w-24" />
				{:else if attention}
					{#if attention.people === 0}
						<span class="text-muted-foreground"
							><span aria-hidden="true">—</span><span class="sr-only">None need attention</span></span
						>
					{:else}
						<span
							data-tone={attention.worst === 'red' ? 'danger' : 'warning'}
							class={attention.worst === 'red' ? 'text-danger-foreground' : 'text-warning-foreground'}
							>{attention.people} {attention.people === 1 ? 'needs' : 'need'} attention</span
						>
					{/if}
				{/if}
			</div>
		</div>

		<div
			class="flex shrink-0 justify-end @max-3xl/data-table:order-2 @3xl/data-table:w-28 short-touch:@min-[35rem]/data-table:order-none! short-touch:@min-[35rem]/data-table:w-auto!"
		>
			{#if hasMenu}
				<DropdownMenu.Root>
					<DropdownMenu.Trigger>
						{#snippet child({ props })}
							<Button
								{...props}
								type="button"
								variant="ghost"
								size="icon-sm"
								class="shrink-0"
								aria-label="Group actions for {group.label}"
							>
								<EllipsisIcon aria-hidden="true" />
							</Button>
						{/snippet}
					</DropdownMenu.Trigger>
					<DropdownMenu.Content align="end">
						{#if canEditGroup}
							<DropdownMenu.Item onSelect={() => ctx.openGroupEditor(groupId)}>Rename</DropdownMenu.Item>
							<DropdownMenu.Item onSelect={() => ctx.openGroupEditor(groupId)}>Add people</DropdownMenu.Item>
						{/if}
						{#if onNoteToEveryone}
							<DropdownMenu.Item onSelect={onNoteToEveryone}>Note to everyone in the Group</DropdownMenu.Item>
						{/if}
						{#if onTogglePin && !sub}
							<DropdownMenu.Item onSelect={() => onTogglePin(group.key)}>
								{pinned ? 'Unpin' : 'Pin'}
							</DropdownMenu.Item>
						{/if}
					</DropdownMenu.Content>
				</DropdownMenu.Root>
			{/if}
		</div>
	</div>
</div>
