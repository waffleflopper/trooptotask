<script lang="ts">
	import { afterNavigate } from '$app/navigation';
	import { untrack } from 'svelte';
	import { personFullName } from '$lib/domain/personName';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import type { AvailabilityEntry } from '$features/calendar/contracts';
	import type { Personnel } from '$features/personnel/contracts';
	import type { AgendaDay, AgendaDuty, AgendaPerson } from '$features/calendar/utils/calendarAgenda';
	import type { CalendarSpan } from '$features/calendar/utils/calendarBars';
	import { availabilityEntryLabel } from '$features/calendar/utils/availabilityLabels';
	import { CALENDAR_DATE_LABEL } from '$features/calendar/utils/calendarRenderState';
	import { formatDayMonth, formatWeekdayDayMonth } from '$lib/utils/dates';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import type { RosterEmpty } from '$features/calendar/contexts/CalendarPageContext.svelte';
	import CalendarRosterEmpty from '../CalendarRosterEmpty.svelte';
	import AssignmentCodeChip from '../AssignmentCodeChip.svelte';
	import { CalendarStatusBadge } from '../calendar-status-badge';
	import AgendaDayCard from './AgendaDayCard.svelte';
	import { revealAgendaDay, scrollSpot } from './revealAgendaDay';

	interface Props {
		days: readonly AgendaDay[];
		rosterEmpty: RosterEmpty | null;
		onClearFilters: () => void;
		personnelHref?: string;
		onDutyClick?: (date: Date) => void;
		onAddStatus?: (date: Date) => void;
		onOpenEntry?: (person: Personnel, entry: AvailabilityEntry, anchor: HTMLElement) => void;
		popoverEntry?: { personId: string; entryId: string } | null;
		/** Today was pressed and its card has not been brought into view yet. */
		todayRequested?: boolean;
		onTodayShown?: () => void;
		/** Browser Back or Forward opened the Calendar, which put the scroll where the person left it. */
		restored?: boolean;
	}

	let {
		days,
		rosterEmpty,
		onClearFilters,
		personnelHref,
		onDutyClick,
		onAddStatus,
		onOpenEntry,
		popoverEntry = null,
		todayRequested = false,
		onTodayShown,
		restored = false
	}: Props = $props();

	// Today's card is brought into view when the agenda opens or Today is pressed. The page keeps settling for a moment
	// after that, as fonts and rows arrive above the card, so the card is brought back until the person moves the view
	// or the moment ends. Nothing here moves the view after that, so a refresh is left alone. Nor is a page that opens
	// already scrolled, or one that browser Back restored.
	const SETTLE_MS = 2500;
	let scroller = $state<HTMLElement | null>(null);
	let list = $state<HTMLElement | null>(null);
	let settling = false;
	let settleTimer: ReturnType<typeof setTimeout> | undefined;
	/** Where this component last put the view. Anywhere else, the person scrolled it, by any means. */
	let placed = 0;
	let periodStart = untrack(() => days[0]?.dateKey);

	function reveal() {
		const card = scroller?.querySelector<HTMLElement>('[data-today]');
		if (!scroller || !card) return false;
		revealAgendaDay(scroller, card);
		placed = scrollSpot(scroller).top;
		return true;
	}
	function startSettling() {
		settling = true;
		clearTimeout(settleTimer);
		settleTimer = setTimeout(() => (settling = false), SETTLE_MS);
	}
	function stopSettling() {
		settling = false;
		clearTimeout(settleTimer);
	}
	/** Brings the card back after the layout moved it, unless the view is no longer where this component left it. */
	function keepCardInView() {
		if (!settling || !scroller) return;
		// The browser holds the view inside the page when the content gets shorter, which is not the person's doing.
		const { top, max } = scrollSpot(scroller);
		if (Math.abs(top - Math.min(placed, max)) < 1) reveal();
		else stopSettling();
	}

	$effect(() => {
		if (!scroller) return;
		const watched = scroller;
		const observer = new ResizeObserver(keepCardInView);
		observer.observe(watched);
		if (list) observer.observe(list);
		observer.observe(document.body);
		const placedByPerson = getComputedStyle(watched).overflowY === 'visible' && (scrollY > 0 || restored);
		if (!placedByPerson && untrack(reveal)) startSettling();
		return () => {
			observer.disconnect();
			clearTimeout(settleTimer);
		};
	});

	// A different period starts at its top, not at the offset left by the reveal. A refresh of the same period does
	// not. Pressing Today asks for the card even when the period has to load first, so the request waits for it.
	$effect(() => {
		const start = days[0]?.dateKey;
		if (!todayRequested && start === periodStart) return;
		untrack(() => {
			if (start !== periodStart) {
				periodStart = start;
				stopSettling();
				scroller?.scrollTo({ top: 0, behavior: 'instant' });
			}
			if (!todayRequested || !reveal()) return;
			startSettling();
			onTodayShown?.();
		});
	});

	// When a link opens the Calendar with its data at hand, SvelteKit scrolls the page to the top after the card was
	// brought into view. That is not the person's doing, so the card is brought back.
	afterNavigate(({ type, shallow }) => {
		if (type === 'popstate' || shallow || !settling || !scroller) return;
		if (scrollSpot(scroller).top === 0) reveal();
	});

	function statusLabel(span: CalendarSpan): string {
		return availabilityEntryLabel(span.entry, new Map([[span.status.id, span.status.name]]));
	}

	function dutyLabel(entry: AgendaPerson, duty: AgendaDuty, day: AgendaDay): string {
		const base = `${duty.type.name} for ${CALENDAR_DATE_LABEL.format(day.date)}: ${personFullName(entry.person)}`;
		return duty.conflict ? `${base}, unavailable: ${duty.conflict}` : base;
	}
</script>

{#if rosterEmpty}
	<CalendarRosterEmpty reason={rosterEmpty} class="min-h-52" {personnelHref} {onClearFilters} />
{:else}
	<div
		bind:this={scroller}
		class="min-h-0 flex-1 overflow-y-auto overscroll-contain max-md:overflow-visible"
		data-testid="calendar-agenda"
	>
		<ol bind:this={list} class="mx-auto flex w-full max-w-3xl flex-col gap-3">
			{#each days as day (day.dateKey)}
				<li data-date={day.dateKey} data-today={day.today || undefined}>
					<AgendaDayCard>
						{#snippet header()}
							<h3 class="font-heading text-sm font-bold text-foreground">{formatWeekdayDayMonth(day.dateKey)}</h3>
							{#if day.today}
								<Badge mono>Today</Badge>
							{/if}
							{#if day.specialDay}
								<Badge variant="warning" class="min-w-0 truncate">{day.specialDay.name}</Badge>
							{/if}
							<span class="ml-auto shrink-0 text-xs text-muted-foreground">
								<span class="font-semibold text-foreground">{day.available}</span> available
							</span>
						{/snippet}
						{#if day.people.length === 0}
							<p class="px-3 py-2.5 text-sm text-muted-foreground">No one out or on duty.</p>
						{:else}
							<ul class="divide-y">
								{#each day.people as entry (entry.person.id)}
									<li
										class="flex flex-col gap-1.5 px-3 py-2 sm:flex-row sm:items-start sm:gap-4"
										data-person-id={entry.person.id}
									>
										<span class="flex min-w-0 items-baseline gap-2 sm:w-52 sm:shrink-0">
											<span class="min-w-8 shrink-0 eyebrow font-semibold text-primary">
												{entry.person.rank}
											</span>
											<span class="truncate text-sm font-semibold text-foreground">
												{entry.person.lastName}, {entry.person.firstName}
											</span>
										</span>
										<span class="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1.5">
											{#each entry.statuses as span (span.entry.id)}
												{@const selected =
													popoverEntry?.personId === entry.person.id && popoverEntry.entryId === span.entry.id}
												<span class={['rounded-lg', selected && 'ring-2 ring-foreground ring-offset-1']}>
													<Button
														variant="ghost"
														size="none"
														class="h-auto"
														aria-label={`${personFullName(entry.person)}, ${statusLabel(span)}`}
														aria-haspopup="dialog"
														aria-expanded={selected}
														data-entry-id={span.entry.id}
														onclick={(event) => onOpenEntry?.(entry.person, span.entry, event.currentTarget)}
													>
														<CalendarStatusBadge statusType={span.status}>{statusLabel(span)}</CalendarStatusBadge>
													</Button>
												</span>
											{/each}
											{#each entry.duties as duty (duty.assignment.id)}
												{#snippet dutyContent()}
													<AssignmentCodeChip code={duty.type.shortName} color={duty.type.color} size="row" />
													<span class="text-sm text-foreground">{duty.type.name}</span>
													{#if duty.conflict}
														<TriangleAlertIcon class="size-3.5 shrink-0" aria-hidden="true" />
														<span class="min-w-0 text-xs">Unavailable: {duty.conflict}</span>
													{/if}
												{/snippet}
												{#if onDutyClick}
													<Button
														variant={duty.conflict ? 'destructive' : 'ghost'}
														size="sm"
														class="h-auto min-h-6 max-w-full flex-wrap justify-start whitespace-normal"
														aria-label={`${dutyLabel(entry, duty, day)}. Edit assignments`}
														data-assignment-id={duty.assignment.id}
														onclick={() => onDutyClick(day.date)}
													>
														{@render dutyContent()}
													</Button>
												{:else}
													<span
														class={[
															'flex max-w-full flex-wrap items-center gap-1.5 rounded-md px-2 py-0.5',
															duty.conflict && 'bg-destructive/10 text-destructive-text'
														]}
														data-assignment-id={duty.assignment.id}
													>
														{@render dutyContent()}
													</span>
												{/if}
											{/each}
										</span>
									</li>
								{/each}
							</ul>
						{/if}
						{#if onAddStatus}
							<div class="border-t">
								<Button
									variant="ghost"
									class="h-11 w-full justify-start"
									aria-label={`Add status for ${formatDayMonth(day.dateKey)}`}
									onclick={() => onAddStatus(day.date)}
								>
									<PlusIcon data-icon="inline-start" aria-hidden="true" />
									Add status
								</Button>
							</div>
						{/if}
					</AgendaDayCard>
				</li>
			{/each}
		</ol>
	</div>
{/if}
