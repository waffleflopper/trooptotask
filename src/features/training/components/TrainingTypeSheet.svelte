<script lang="ts">
	import { personShortName } from '$lib/domain/personName';
	import { onDestroy, tick, untrack } from 'svelte';
	import * as Alert from '$lib/components/ui/alert';
	import * as AppDialog from '$lib/components/ui/app-dialog';
	import { Button } from '$lib/components/ui/button';
	import { Checkbox } from '$lib/components/ui/checkbox';
	import { ConfirmDialog } from '$lib/components/ui/confirm-dialog';
	import * as Field from '$lib/components/ui/field';
	import { Input } from '$lib/components/ui/input';
	import * as InputGroup from '$lib/components/ui/input-group';
	import * as ToggleGroup from '$lib/components/ui/toggle-group';
	import * as SegmentedFilter from '$lib/components/patterns/segmented-filter';
	import { rankCodesForOptions, type Personnel, type RankCatalogEntry } from '$features/personnel/contracts';
	import { rejectedRequestMessage } from '$lib/stores/core';
	import { formatDayMonthYear } from '$lib/utils/dates';
	import { PendingSave } from '$lib/web/pendingSave.svelte';
	import { trainingTypesStore } from '../stores/trainingTypes.svelte';
	import type { TrainingPageAccess } from '../contracts';
	import type { TrainingType } from '../training.types';
	import { renewalTimeline } from '../utils/trainingRenewalTimeline';
	import {
		applicabilityMatches,
		newTrainingTypeDraft,
		trainingTypeDraftFrom,
		trainingTypeInputFromDraft,
		validateTrainingTypeDraft,
		type ApplicabilityChip,
		type ApplicabilityDraft,
		type RenewalDraft
	} from '../utils/trainingTypeDraft';
	import ApplicabilityChipField from './ApplicabilityChipField.svelte';

	let {
		org,
		type,
		position,
		catalogSize,
		nextSortOrder,
		personnel,
		rankCatalog,
		today,
		onSaved,
		onArchived,
		returnFocus,
		onClose
	}: {
		org: TrainingPageAccess;
		type: TrainingType | null;
		position: number;
		catalogSize: number;
		nextSortOrder: number;
		personnel: Personnel[];
		rankCatalog: RankCatalogEntry[] | undefined;
		today: string;
		onSaved: (typeId: string) => void;
		onArchived: () => void;
		returnFocus: () => void;
		onClose: () => void;
	} = $props();

	const openedIn = untrack(() => org.orgId);
	const SWATCHES = [
		{ color: '#4a6a9a', name: 'Blue' },
		{ color: '#6b8a52', name: 'Green' },
		{ color: '#3d8b8b', name: 'Teal' },
		{ color: '#6f6a9a', name: 'Indigo' },
		{ color: '#8a5a8f', name: 'Purple' },
		{ color: '#8a6a4a', name: 'Brown' },
		{ color: '#6b7280', name: 'Gray' },
		{ color: '#4a5568', name: 'Slate' }
	];
	const RENEWAL_OPTIONS = [
		{ value: 'months', label: 'Every few months' },
		{ value: 'cardDate', label: 'Date on the card' },
		{ value: 'never', label: 'Never expires' }
	] as const;
	const MODE_OPTIONS = [
		{ value: 'everyone', label: 'Everyone' },
		{ value: 'onlySome', label: 'Only some' },
		{ value: 'optional', label: 'Optional' }
	] as const;
	const PREVIEW_NAMES = 5;

	const saving = new PendingSave();
	let alive = true;
	onDestroy(() => (alive = false));
	const stillHere = () => alive && org.orgId === openedIn;

	let draft = $state(
		untrack(() => (type ? trainingTypeDraftFrom(type) : { ...newTrainingTypeDraft(), sortOrder: nextSortOrder }))
	);
	const savedDraft = JSON.stringify(draft);
	const dirty = $derived(JSON.stringify(draft) !== savedDraft);
	let showExcept = $state(untrack(() => draft.applicability.except.length > 0));
	let attempted = $state(false);
	let touched = $state<Record<string, boolean>>({});
	let error = $state('');
	let confirmingArchive = $state(false);
	let archiveError = $state('');
	let archiving = $state(false);
	let nameInput = $state<HTMLInputElement | null>(null);
	let form = $state<HTMLFormElement | null>(null);

	const errors = $derived(validateTrainingTypeDraft(draft));
	const shown = (field: keyof typeof errors) => (attempted || touched[field] ? errors[field] : undefined);
	// A field's error opens a gap above everything under it. Leaving a field by pressing a control would move that
	// control away before the press ends, and the click would be lost. So a field left during a press is marked once the
	// press ends, which is its click, or a moment after its release when no click follows.
	let pressing = false;
	let leftDuringPress: string[] = [];
	let settleTimer: ReturnType<typeof setTimeout> | undefined;
	const touch = (field: string) => () => {
		if (pressing) leftDuringPress.push(field);
		else touched[field] = true;
	};
	function settlePress() {
		clearTimeout(settleTimer);
		settleTimer = setTimeout(() => {
			pressing = false;
			if (!alive) return;
			for (const field of leftDuringPress) touched[field] = true;
			leftDuringPress = [];
		}, 0);
	}
	function releasePress() {
		clearTimeout(settleTimer);
		settleTimer = setTimeout(settlePress, 350);
	}
	onDestroy(() => clearTimeout(settleTimer));

	const renewal = $derived(draft.renewal);
	const applicability = $derived(draft.applicability);
	const matches = $derived(applicabilityMatches(applicability, personnel));
	const timeline = $derived(
		renewal.kind === 'months'
			? renewalTimeline(today, renewal.months, renewal.firstWarningDays, renewal.finalWarningDays)
			: null
	);
	const exemptNow = $derived(personnel.filter((person) => draft.exemptPersonnelIds.includes(person.id)).length);

	const distinct = (values: string[]) => [...new Set(values.filter(Boolean))].sort();
	const options = $derived<ApplicabilityChip[]>([
		...distinct(personnel.map((person) => person.clinicRole)).map((value) => ({ kind: 'role' as const, value })),
		...distinct(personnel.map((person) => person.mos)).map((value) => ({ kind: 'mos' as const, value })),
		...rankCodesForOptions({
			rankCatalog,
			observedRanks: personnel.map((person) => person.rank),
			preserveRanks: [...applicability.only, ...applicability.except]
				.filter((chip) => chip.kind === 'rank')
				.map((chip) => chip.value)
		}).map((value) => ({ kind: 'rank' as const, value }))
	]);

	const title = $derived(type ? type.name : draft.name.trim() || 'Untitled type');
	const eyebrow = $derived(
		type
			? `Edit training type · ${position} of ${catalogSize}`
			: `New training type · ${catalogSize + 1} of ${catalogSize + 1}`
	);
	const appliesLine = $derived(`Applies to ${matches.matched.length} of ${personnel.length} personnel`);

	function names(people: Personnel[]): string {
		const shownNames = people.slice(0, PREVIEW_NAMES).map((person) => personShortName(person).trim());
		const more = people.length - PREVIEW_NAMES;
		return more > 0 ? `${shownNames.join(', ')} and ${more} more` : shownNames.join(', ');
	}

	let lastRenewal = untrack(() => ({
		months: draft.preservedRenewalFields.expirationMonths ?? 12,
		firstWarningDays: draft.preservedRenewalFields.warningDaysYellow,
		finalWarningDays: draft.preservedRenewalFields.warningDaysOrange
	}));

	function chooseRenewal(kind: RenewalDraft['kind']) {
		if (kind === renewal.kind) return;
		if (renewal.kind !== 'never') lastRenewal = { ...lastRenewal, ...renewal };
		const { months, firstWarningDays, finalWarningDays } = lastRenewal;
		draft.renewal =
			kind === 'months'
				? { kind, months, firstWarningDays, finalWarningDays }
				: kind === 'cardDate'
					? { kind, firstWarningDays, finalWarningDays }
					: { kind };
	}

	function chooseMode(mode: ApplicabilityDraft['mode']) {
		draft.applicability.mode = mode;
		if (mode === 'optional') {
			draft.applicability.only = [];
			draft.applicability.except = [];
			showExcept = false;
		} else if (mode === 'everyone') {
			draft.applicability.only = [];
		}
	}

	function setNumber(field: 'months' | 'firstWarningDays' | 'finalWarningDays', event: Event) {
		const value = (event.currentTarget as HTMLInputElement).valueAsNumber;
		const current = draft.renewal;
		if (current.kind === 'never') return;
		if (field === 'months') {
			if (current.kind === 'months') current.months = value;
		} else current[field] = value;
	}

	const numberValue = (value: number) => (Number.isNaN(value) ? '' : value);

	async function focusFirstInvalid() {
		await tick();
		form?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
	}

	function submit() {
		attempted = true;
		if (Object.keys(errors).length > 0) void focusFirstInvalid();
		else void saving.run(save);
	}

	async function save() {
		error = '';
		const savingDraft = { ...draft, name: draft.name.trim(), description: draft.description?.trim() || null };
		const {
			exemptPersonnelIds: _exemptPersonnelIds,
			sortOrder: _sortOrder,
			...fields
		} = trainingTypeInputFromDraft(savingDraft, 'update');
		try {
			const saved = type
				? (await trainingTypesStore.updateOrThrow(type.id, fields)) && type.id
				: (await trainingTypesStore.add(trainingTypeInputFromDraft(savingDraft)))?.id;
			if (!stillHere()) return;
			if (!saved) {
				error = 'Failed to save training type.';
				return;
			}
			onSaved(saved);
		} catch (failure) {
			if (stillHere()) error = rejectedRequestMessage(failure, 'Failed to save training type.');
		}
	}

	async function archiveType(target: TrainingType) {
		archiving = true;
		archiveError = '';
		try {
			await trainingTypesStore.setArchived(target.id, true);
			if (!stillHere()) return;
			confirmingArchive = false;
			onArchived();
		} catch (failure) {
			if (stillHere()) archiveError = rejectedRequestMessage(failure, 'Failed to archive training type. Try again.');
		} finally {
			archiving = false;
		}
	}
</script>

<svelte:window
	onpointerdowncapture={() => {
		clearTimeout(settleTimer);
		pressing = true;
	}}
	onpointerup={releasePress}
	onpointercancel={settlePress}
	onclick={settlePress}
/>

{#snippet section(heading: string, aside?: string)}
	<div class="flex items-baseline justify-between gap-3">
		<h3 class="eyebrow">{heading}</h3>
		{#if aside}
			<p class="eyebrow">{aside}</p>
		{/if}
	</div>
{/snippet}

<AppDialog.Root open busy={saving.pending || archiving} closeBlocked={dirty} {onClose}>
	<AppDialog.Content
		presentation="sheet"
		size="wide"
		onOpenAutoFocus={(event) => {
			event.preventDefault();
			nameInput?.focus();
		}}
		onCloseAutoFocus={(event) => {
			event.preventDefault();
			returnFocus();
		}}
	>
		<AppDialog.Header {eyebrow}>
			<AppDialog.Title>{title}</AppDialog.Title>
			<AppDialog.Description>{appliesLine}</AppDialog.Description>
		</AppDialog.Header>

		<AppDialog.Body>
			<form
				bind:this={form}
				id="training-type-form"
				class="divide-y"
				novalidate
				onsubmit={(event) => {
					event.preventDefault();
					submit();
				}}
			>
				<fieldset class="contents" disabled={saving.pending || archiving}>
					<div class="grid gap-4 py-5 first:pt-0 last:pb-0">
						{@render section('Basics')}
						<div class="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start">
							<Field.Root>
								<Field.Label for="type-name">Name</Field.Label>
								<Input
									id="type-name"
									bind:ref={nameInput}
									value={draft.name}
									oninput={(event) => (draft.name = event.currentTarget.value)}
									onblur={touch('name')}
									maxlength={100}
									placeholder="e.g. Hazmat certification"
								/>
								{#if shown('name')}<Field.Error>{shown('name')}</Field.Error>{/if}
							</Field.Root>
							<Field.Root>
								<Field.Title id="type-color-label">Color</Field.Title>
								<div class="flex flex-wrap items-center gap-2">
									<ToggleGroup.Root
										type="single"
										class="flex-wrap"
										aria-labelledby="type-color-label"
										bind:value={
											() => (SWATCHES.some((swatch) => swatch.color === draft.color) ? draft.color : ''),
											(value) => {
												if (value) draft.color = value;
											}
										}
									>
										{#each SWATCHES as swatch (swatch.color)}
											<ToggleGroup.Item value={swatch.color} aria-label={swatch.name}>
												<span
													class="size-4 rounded-sm bg-(--swatch) ring-offset-2 ring-offset-background in-data-[state=on]:ring-2 in-data-[state=on]:ring-foreground"
													style:--swatch={swatch.color}
												></span>
											</ToggleGroup.Item>
										{/each}
									</ToggleGroup.Root>
									<Input type="color" aria-label="Custom color" class="w-14 cursor-pointer" bind:value={draft.color} />
								</div>
							</Field.Root>
						</div>
						<Field.Root>
							<div class="flex items-baseline justify-between">
								<Field.Label for="type-description">Description</Field.Label>
								<span class="text-sm text-muted-foreground">Optional</span>
							</div>
							<Input
								id="type-description"
								value={draft.description ?? ''}
								oninput={(event) => (draft.description = event.currentTarget.value)}
								placeholder="What it covers, or who teaches it"
							/>
						</Field.Root>
					</div>

					<div class="grid gap-4 py-5 first:pt-0 last:pb-0">
						{@render section('Renewal')}
						<SegmentedFilter.Root
							label="Renewal"
							options={RENEWAL_OPTIONS}
							bind:value={() => renewal.kind, chooseRenewal}
						/>
						{#if renewal.kind !== 'never'}
							<div class="grid gap-4 sm:grid-cols-3">
								{#if renewal.kind === 'months'}
									<Field.Root>
										<Field.Label for="type-months">Good for</Field.Label>
										<InputGroup.Root
											><InputGroup.Input
												id="type-months"
												type="number"
												min="1"
												max="120"
												value={numberValue(renewal.months)}
												oninput={(event) => setNumber('months', event)}
												onblur={touch('months')}
											/><InputGroup.Addon align="inline-end"
												><InputGroup.Text aria-hidden="true">months</InputGroup.Text></InputGroup.Addon
											></InputGroup.Root
										>
										{#if shown('months')}<Field.Error>{shown('months')}</Field.Error>{/if}
									</Field.Root>
								{/if}
								<Field.Root>
									<Field.Label for="type-first-warning">First warning</Field.Label>
									<InputGroup.Root
										><InputGroup.Input
											id="type-first-warning"
											type="number"
											min="1"
											value={numberValue(renewal.firstWarningDays)}
											oninput={(event) => setNumber('firstWarningDays', event)}
											onblur={touch('firstWarningDays')}
										/><InputGroup.Addon align="inline-end"
											><InputGroup.Text aria-hidden="true">days out</InputGroup.Text></InputGroup.Addon
										></InputGroup.Root
									>
									{#if shown('firstWarningDays')}<Field.Error>{shown('firstWarningDays')}</Field.Error>{/if}
								</Field.Root>
								<Field.Root>
									<Field.Label for="type-final-warning">Final warning</Field.Label>
									<InputGroup.Root
										><InputGroup.Input
											id="type-final-warning"
											type="number"
											min="0"
											value={numberValue(renewal.finalWarningDays)}
											oninput={(event) => setNumber('finalWarningDays', event)}
											onblur={touch('finalWarningDays')}
										/><InputGroup.Addon align="inline-end"
											><InputGroup.Text aria-hidden="true">days out</InputGroup.Text></InputGroup.Addon
										></InputGroup.Root
									>
									{#if shown('finalWarningDays')}<Field.Error>{shown('finalWarningDays')}</Field.Error>{/if}
								</Field.Root>
							</div>
						{/if}
						{#if timeline}
							<div class="grid gap-2" data-testid="renewal-timeline">
								<div class="relative h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
									<span
										class="absolute inset-y-0 left-(--start) w-(--span) border border-warning bg-warning/25"
										style:--start="{timeline.firstWarningShare * 100}%"
										style:--span="{Math.max(0, timeline.finalWarningShare - timeline.firstWarningShare) * 100}%"
									></span>
									<span
										class="absolute inset-y-0 right-0 left-(--start) bg-destructive"
										style:--start="{timeline.finalWarningShare * 100}%"
									></span>
								</div>
								<p class="flex flex-wrap justify-between gap-x-4 gap-y-1 eyebrow">
									<span>Done {formatDayMonthYear(timeline.done)}</span>
									<span>
										Warn {formatDayMonthYear(timeline.firstWarning)} · {formatDayMonthYear(timeline.finalWarning)}
									</span>
									<span class="text-danger-foreground">Expires {formatDayMonthYear(timeline.expires)}</span>
								</p>
							</div>
						{:else if renewal.kind === 'cardDate'}
							<p class="text-sm text-muted-foreground">Each person's own card date sets when these warnings start.</p>
						{/if}
					</div>

					<div class="grid gap-4 py-5 first:pt-0 last:pb-0">
						{@render section('Who needs it', `${matches.matched.length} of ${personnel.length} personnel`)}
						<SegmentedFilter.Root
							label="Who needs it"
							options={MODE_OPTIONS}
							bind:value={() => applicability.mode, chooseMode}
						/>
						{#if applicability.mode === 'optional'}
							<p class="text-sm text-muted-foreground">
								Tracked but not required. People without a record show as not required, and people with one show their
								status.
							</p>
						{:else}
							{#if applicability.mode === 'onlySome'}
								<Field.Root>
									<Field.Label for="type-only">Only</Field.Label>
									<ApplicabilityChipField
										id="type-only"
										label="Only these roles, MOS and ranks"
										{options}
										bind:chips={draft.applicability.only}
									/>
									<p class="text-sm text-muted-foreground">
										{#if applicability.only.length === 0}
											Add a role, MOS or rank, or choose Everyone.
										{:else if matches.matched.length === 0}
											Matches nobody.
										{:else}
											Matches {matches.matched.length}: {names(matches.matched)}
										{/if}
									</p>
								</Field.Root>
							{/if}
							{#if showExcept}
								<Field.Root>
									<Field.Label for="type-except">Except</Field.Label>
									<ApplicabilityChipField
										id="type-except"
										label="Except these roles, MOS and ranks"
										{options}
										bind:chips={draft.applicability.except}
									/>
									<p class="text-sm text-muted-foreground">
										{#if matches.removedByExcept.length === 0}
											Excludes nobody.
										{:else}
											Excludes {matches.removedByExcept.length}: {names(matches.removedByExcept)}
										{/if}
									</p>
								</Field.Root>
							{:else}
								<Button type="button" variant="link" size="none" class="w-fit" onclick={() => (showExcept = true)}>
									+ Add an exception
								</Button>
							{/if}
						{/if}
					</div>

					<div class="grid gap-4 py-5 first:pt-0 last:pb-0">
						{@render section('Exemptions')}
						<Field.Root orientation="horizontal" class="items-start">
							<Checkbox id="type-exemptions" bind:checked={draft.canBeExempted} />
							<Field.Content>
								<Field.Label for="type-exemptions">Allow exemptions</Field.Label>
								<Field.Description>
									Leaders can mark a person exempt from the matrix or their record sheet.
									{#if exemptNow > 0}{exemptNow} {exemptNow === 1 ? 'is' : 'are'} exempt now.{/if}
								</Field.Description>
							</Field.Content>
						</Field.Root>
					</div>

					{#if error}
						<div class="py-4 last:pb-0">
							<Alert.Root variant="destructive" role="alert">
								<Alert.Description>{error}</Alert.Description>
							</Alert.Root>
						</div>
					{/if}
				</fieldset>
			</form>
		</AppDialog.Body>

		<AppDialog.Footer class="sm:justify-between">
			{#if type}
				<Button
					variant="link"
					size="none"
					disabled={saving.pending || archiving}
					onclick={() => {
						archiveError = '';
						confirmingArchive = true;
					}}
				>
					Archive type
				</Button>
			{:else}
				<span></span>
			{/if}
			<div class="flex gap-2">
				<Button variant="outline" disabled={saving.pending || archiving} onclick={onClose}>Cancel</Button>
				<Button type="submit" form="training-type-form" disabled={saving.pending || archiving}>
					{type ? 'Save changes' : 'Create type'}
				</Button>
			</div>
		</AppDialog.Footer>
	</AppDialog.Content>
</AppDialog.Root>

{#if confirmingArchive && type}
	<ConfirmDialog
		title="Archive Training Type"
		message="Archive '{type.name}'? Its training records stay. It leaves the matrix, record pickers, readiness counts and Training reports. You can restore it from Archived on this page."
		confirmLabel="Archive"
		variant="default"
		onConfirm={() => archiveType(type)}
		onCancel={() => (confirmingArchive = false)}
	>
		{#if archiveError}
			<Alert.Root variant="destructive"><Alert.Description>{archiveError}</Alert.Description></Alert.Root>
		{/if}
	</ConfirmDialog>
{/if}
