<script lang="ts">
	import CalendarTypesEmptyState from './CalendarTypesEmptyState.svelte';
	import type { Personnel } from '$features/personnel/contracts';
	import type { AvailabilityEntry, StatusType } from '$features/calendar/contracts';
	import { formatDate } from '$lib/utils/dates';
	import { toastStore } from '$lib/stores/toast.svelte';
	import { rejectedRequestMessage } from '$lib/stores/core';
	import type { ToastAction } from '$lib/stores/toast.svelte';
	import { AVAILABILITY_UNDO_MS, type AvailabilityUndoChange } from '$features/calendar/availabilityUndo';
	import * as Alert from '$lib/components/ui/alert';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import { useDataTableSelection } from '$lib/components/ui/data-table';
	import { DatePicker } from '$lib/components/ui/date-picker';
	import * as Field from '$lib/components/ui/field';
	import { Input } from '$lib/components/ui/input';
	import { Spinner } from '$lib/components/ui/spinner';
	import * as ToggleGroup from '$lib/components/ui/toggle-group';
	import { getCalendarRangeCoordinator } from '$features/calendar/calendarWorkspaceLane';
	import { classifyBulkAddOverlaps, validateDateRange } from '$features/calendar/utils/availabilityMutation';
	import { layoutBars, shortRangeLabel, StatusBar } from '$lib/components/patterns/calendar-bars';
	import type { CalendarSpan } from '$features/calendar/utils/calendarBars';
	import { projectBulkRosterAvailability } from '$features/calendar/utils/bulkRosterAvailability';
	import { dayWindow, toDayNumber } from '$lib/utils/dayNumber';
	import type { AvailabilityPrefill } from '$features/calendar/taskings/staffing/availabilityPrefill';
	import BulkDiscardDialog from './BulkDiscardDialog.svelte';
	import BulkStepHeading from './BulkStepHeading.svelte';
	import RosterPicker from './RosterPicker.svelte';
	import { confirmDiscard } from '$lib/web/unsavedWork.svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { untrack, type Snippet } from 'svelte';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';

	interface GroupData {
		groupId: string | null;
		group: string;
		personnel: Personnel[];
	}

	interface Props {
		personnelByGroup: GroupData[];
		statusTypes: StatusType[];
		availabilityEntries: readonly AvailabilityEntry[];
		onApply: (
			personnelIds: string[],
			statusTypeId: string,
			startDate: string,
			endDate: string,
			note: string | null
		) => Promise<AvailabilityEntry[]>;
		onComplete: () => void;
		undoAction?: (change: AvailabilityUndoChange) => ToastAction;
		prefill?: AvailabilityPrefill | null;
		staleRefreshAlert?: Snippet;
	}

	let {
		personnelByGroup,
		statusTypes,
		availabilityEntries,
		onApply,
		onComplete,
		undoAction,
		prefill = null,
		staleRefreshAlert
	}: Props = $props();

	const todayStr = formatDate(new Date());
	let statusSelection = $state('');
	let startDate = $state(untrack(() => prefill?.startDate) ?? todayStr);
	let endDate = $state(untrack(() => prefill?.endDate) ?? todayStr);
	let note = $state('');
	let isSubmitting = $state(false);

	const allPersonnel = $derived(personnelByGroup.flatMap((g) => g.personnel));
	const selection = useDataTableSelection<Personnel>({ rows: () => allPersonnel, rowKey: (p) => p.id });
	function selectPrefilled() {
		const wanted = new Set(prefill?.personnelIds);
		for (const person of allPersonnel) if (wanted.has(person.id)) selection.toggleRow(person, 0, true);
	}
	selectPrefilled();

	const pickable = $derived(statusTypes.filter((status) => !status.archivedAt));
	const statusId = $derived(pickable.some((s) => s.id === statusSelection) ? statusSelection : (pickable[0]?.id ?? ''));
	const selectedStatus = $derived(statusTypes.find((s) => s.id === statusId));

	// Work is whatever differs from how the form opened, or from the last full save, so a prefilled form leaves freely.
	// The form shows the first status until one is picked, so the status the user sees counts, not the raw selection.
	const shownStatus = () => (statusId === pickable[0]?.id ? '' : statusId);
	const draft = () => JSON.stringify([[...selection.selectedKeys].sort(), shownStatus(), startDate, endDate, note]);
	let saved = $state(draft());
	const discard = confirmDiscard(() => (isSubmitting ? 'saving' : draft() === saved ? 'clean' : 'dirty'), false);
	const range = $derived(validateDateRange(startDate, endDate));
	const readRange = $derived(range.valid ? { rangeStart: startDate, rangeEnd: endDate } : null);
	const readNeed = $derived(readRange ? { availability: readRange } : null);

	const read = getCalendarRangeCoordinator().need(() => readNeed);
	const readStatus = $derived(readNeed ? read.matrixStatus : null);

	const overlaps = $derived(
		readRange && statusId
			? classifyBulkAddOverlaps({ entries: availabilityEntries, statusTypeId: statusId, range: readRange })
			: new Map()
	);
	const availability = $derived(projectBulkRosterAvailability({ overlaps, statusTypes, range: readRange }));

	const batch = $derived(selection.selectedRows.filter((p) => overlaps.get(p.id)?.kind !== 'already-on-status'));
	const overlapping = $derived(batch.filter((p) => overlaps.get(p.id)?.kind === 'overlap'));
	const overlappedStatusNames = $derived.by(() => {
		const names = new SvelteSet<string>();
		for (const person of overlapping) {
			for (const entry of overlaps.get(person.id)?.otherStatus ?? []) {
				names.add(statusTypes.find((s) => s.id === entry.statusTypeId)?.name ?? 'Unavailable');
			}
		}
		return [...names].join(', ');
	});
	const canSave = $derived(!!selectedStatus && readStatus === 'ready' && batch.length > 0 && !isSubmitting);

	const preview = $derived.by(() => {
		if (!readRange || !selectedStatus) return null;
		const start = toDayNumber(startDate);
		const end = toDayNumber(endDate);
		const entry: AvailabilityEntry = {
			id: 'preview',
			personnelId: '',
			statusTypeId: selectedStatus.id,
			startDate,
			endDate,
			note: note.trim() || null
		};
		const span: CalendarSpan = { entry, status: selectedStatus, start, end };
		const { bars } = layoutBars([span], dayWindow(startDate, end - start + 1), { view: 'month', showStatusText: true });
		return bars[0] ?? null;
	});
	const datesLabel = $derived(
		range.valid ? shortRangeLabel(toDayNumber(startDate), toDayNumber(endDate)) : (range.error ?? '')
	);

	async function handleSubmit() {
		if (!canSave) return;
		isSubmitting = true;
		try {
			const people = batch;
			const ids = people.map((p) => p.id);
			const inserted = await onApply(ids, statusId, startDate, endDate, note.trim() || null);
			const insertedIds = inserted.map((entry) => entry.personnelId);
			if (insertedIds.length === 0) {
				toastStore.error('Failed to apply status');
				return;
			}
			const someFailed = insertedIds.length < ids.length;
			if (someFailed) {
				const insertedSet = new Set(insertedIds);
				const failed = people.filter((p) => !insertedSet.has(p.id));
				selection.clear();
				for (const p of failed) selection.toggleRow(p, 0, true);
				toastStore.error(
					`Applied status to ${insertedIds.length} of ${ids.length} people — the ${failed.length} who failed are still selected so you can retry`
				);
			} else {
				toastStore.success(
					`Applied status to ${insertedIds.length} ${insertedIds.length === 1 ? 'person' : 'people'}`,
					undoAction ? AVAILABILITY_UNDO_MS : undefined,
					undoAction?.({ remove: inserted })
				);
				selection.clear();
			}
			if (!someFailed) {
				// Everyone is saved, so leaving is free before onComplete, which may navigate. People who failed
				// stay selected for a retry, which is unsaved work, so a partial save keeps asking.
				saved = draft();
				isSubmitting = false;
				onComplete();
			}
		} catch (error) {
			toastStore.error(rejectedRequestMessage(error, 'Failed to apply status'));
		} finally {
			isSubmitting = false;
		}
	}
</script>

{#if read.heldRereadFailed}
	{@render staleRefreshAlert?.()}
{/if}
{#if prefill}
	<Alert.Root class="mb-4">
		<Alert.Description>
			Prefilled from a tasking’s picked people and execution dates. These entries record which tasking they were set
			for, and changing who is picked later does not update them.
		</Alert.Description>
	</Alert.Root>
{/if}

<div class="grid items-start gap-6 min-[1101px]:grid-cols-[minmax(320px,380px)_minmax(0,1fr)]">
	<Card.Root class="min-[1101px]:sticky min-[1101px]:top-20">
		<Card.Header>
			<BulkStepHeading eyebrow="Step 1" title="What and when" />
		</Card.Header>

		<Card.Content>
			<div class="grid gap-4">
				<Field.Root>
					<Field.Title id="bulk-add-status">Status</Field.Title>
					<ToggleGroup.Root
						type="single"
						variant="outline"
						class="flex-wrap"
						aria-labelledby="bulk-add-status"
						disabled={isSubmitting}
						bind:value={
							() => statusId,
							(value) => {
								if (value) statusSelection = value;
							}
						}
					>
						{#each pickable as status (status.id)}
							<ToggleGroup.Item value={status.id}>
								<span
									class="size-2.5 rounded-sm bg-(--status-color)"
									style:--status-color={status.color}
									aria-hidden="true"
								></span>
								{status.name}
							</ToggleGroup.Item>
						{/each}
					</ToggleGroup.Root>
					{#if pickable.length === 0}
						<div class="text-sm text-muted-foreground"><CalendarTypesEmptyState kind="status" /></div>
					{/if}
				</Field.Root>

				<Field.Set>
					<Field.Legend variant="label">Dates</Field.Legend>
					<div class="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
						<DatePicker
							id="startDate"
							aria-label="Start date"
							bind:value={startDate}
							placeholder="Select start date"
							disabled={isSubmitting}
						/>
						<ArrowRight class="size-4 text-muted-foreground" aria-hidden="true" />
						<DatePicker
							id="endDate"
							aria-label="End date"
							bind:value={endDate}
							placeholder="Select end date"
							disabled={isSubmitting}
						/>
					</div>
					{#if range.dayCount > 0}
						<p class="text-xs text-muted-foreground">
							<span class="font-semibold text-accent-text">{range.dayCount}</span>
							{range.dayCount === 1 ? 'day' : 'days'}
						</p>
					{/if}
				</Field.Set>

				{#if range.error}
					<Alert.Root id="date-error" variant="destructive">
						<Alert.Description>{range.error}</Alert.Description>
					</Alert.Root>
				{/if}

				<Field.Root>
					<Field.Label for="bulkNote">Note</Field.Label>
					<Input
						id="bulkNote"
						type="text"
						bind:value={note}
						disabled={isSubmitting}
						maxlength={200}
						placeholder="Optional note (e.g., JRTC rotation)"
					/>
				</Field.Root>

				<div class="grid gap-1.5">
					<p class="eyebrow font-semibold">Preview</p>
					<div class="rounded-md bg-muted p-3">
						{#if preview}
							<StatusBar class="w-fit max-w-full" status={preview.status} label={preview.label} />
						{:else}
							<p class="text-xs text-muted-foreground">Choose a status and valid dates to preview the bar.</p>
						{/if}
					</div>
				</div>
			</div>
		</Card.Content>
	</Card.Root>

	<div class="grid min-w-0 gap-4">
		{#if readStatus === 'error'}
			<Alert.Root variant="destructive">
				<Alert.Description>
					<div class="flex flex-wrap items-center justify-between gap-2">
						<span>Could not read the existing entries for these dates, so overlaps are unknown.</span>
						<Button type="button" variant="outline" size="sm" onclick={() => read.retry()}>Retry</Button>
					</div>
				</Alert.Description>
			</Alert.Root>
		{/if}
		<RosterPicker {personnelByGroup} {selection} {availability} disabled={isSubmitting} />
	</div>
</div>

<section
	aria-label="Bulk add summary"
	data-theme="dark"
	class="sticky bottom-4 mt-6 max-md:bottom-[calc(--spacing(4)+var(--safe-bottom)+var(--tab-bar-height))] flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-border p-3 shadow-md"
>
	<p class="mr-auto flex min-w-0 flex-wrap items-center gap-2 text-sm" aria-live="polite">
		{#if selectedStatus}
			<span class="size-3 rounded-sm bg-(--status-color)" style:--status-color={selectedStatus.color} aria-hidden="true"
			></span>
			<span>
				Add <strong>{selectedStatus.name}</strong> to {batch.length}
				{batch.length === 1 ? 'person' : 'people'} · {datesLabel}
			</span>
		{:else}
			<span class="text-muted-foreground">Choose a status to add.</span>
		{/if}
	</p>
	{#if overlapping.length > 0}
		<p class="flex items-center gap-1.5 text-xs text-warning">
			<TriangleAlert class="size-3.5" aria-hidden="true" />
			{overlapping.length}
			{overlapping.length === 1 ? 'person overlaps' : 'people overlap'} existing {overlappedStatusNames}
		</p>
	{/if}
	{#if readStatus === 'loading'}
		<p class="flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
			<Spinner class="size-3.5" />
			Checking existing entries…
		</p>
	{/if}
	<Button type="button" variant="ghost" disabled={isSubmitting} onclick={() => selection.clear()}>Clear</Button>
	<Button type="button" variant="accent" disabled={!canSave} onclick={handleSubmit}>
		{#if isSubmitting}
			<Spinner />
			Applying...
		{:else}
			Add to {batch.length}
			{batch.length === 1 ? 'person' : 'people'}
		{/if}
	</Button>
</section>

<BulkDiscardDialog {discard} />
