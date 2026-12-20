<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import * as Alert from '$lib/components/ui/alert';
	import * as AppDialog from '$lib/components/ui/app-dialog';
	import { Button } from '$lib/components/ui/button';
	import { Checkbox } from '$lib/components/ui/checkbox';
	import * as Combobox from '$lib/components/ui/combobox';
	import { DatePicker } from '$lib/components/ui/date-picker';
	import * as Field from '$lib/components/ui/field';
	import { Input } from '$lib/components/ui/input';
	import * as NativeSelect from '$lib/components/ui/native-select';
	import type { ChunkReply } from '$lib/components/patterns/import-flow';
	import { toastStore } from '$lib/stores/toast.svelte';
	import { formatToday } from '$lib/utils/dates';
	import {
		CRITICAL_TASK_WRITE_UNCONFIRMED_MESSAGE,
		ICT_IMPORT_MAX_RECORDS,
		type IctCompletionImportRecord
	} from '../contracts';
	import { ICT_VALIDATION_METHODS, type IctTask, type IctValidationMethod } from '../criticalTasks.types';
	import { isIctTaskApplicableToMos } from '../utils/ictTaskLibrary';
	import { lastValidationMethod, rememberValidationMethod } from '../utils/lastValidationMethod';
	import type { Personnel } from '$features/personnel/contracts';

	interface GroupFilter {
		options: readonly { value: string; label: string }[];
		initial: string;
		personnelIdsIn: (groupId: string) => ReadonlySet<string>;
	}

	interface Props {
		personnel: readonly Personnel[];
		tasks: readonly IctTask[];
		groupFilter?: GroupFilter;
		onSave: (records: IctCompletionImportRecord[]) => Promise<ChunkReply>;
		onClose: () => void;
	}

	let { personnel, tasks, groupFilter, onSave, onClose }: Props = $props();

	let disposed = false;
	onDestroy(() => {
		disposed = true;
	});

	const methodOptions = [
		{ value: '', label: 'Select validation method' },
		...ICT_VALIDATION_METHODS.map((method) => ({ value: method, label: method }))
	];
	const checked = new SvelteSet<string>();
	let taskId = $state('');
	let completedAt = $state(formatToday());
	let method = $state<string>(lastValidationMethod());
	const opening = untrack(() => ({ completedAt, method }));
	let search = $state('');
	let groupId = $state(untrack(() => groupFilter?.initial ?? ''));
	let isSaving = $state(false);
	let saveError = $state<string | null>(null);
	let failures = $state<{ id: string; name: string; reason: string }[]>([]);

	const taskOptions = $derived(
		[...tasks]
			.sort((a, b) => a.sortOrder - b.sortOrder || a.taskCode.localeCompare(b.taskCode))
			.map((task) => ({ value: task.id, label: `${task.taskCode} ${task.title}` }))
	);
	const selectedTask = $derived(tasks.find((task) => task.id === taskId) ?? null);
	const candidates = $derived(
		(selectedTask ? personnel.filter((person) => isIctTaskApplicableToMos(selectedTask, person.mos)) : []).sort(
			(a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName)
		)
	);
	const inGroup = $derived(groupFilter && groupId ? groupFilter.personnelIdsIn(groupId) : null);
	const visible = $derived.by(() => {
		const query = search.trim().toLowerCase();
		const inScope = inGroup ? candidates.filter((person) => inGroup.has(person.id)) : candidates;
		if (!query) return inScope;
		return inScope.filter((person) =>
			`${person.rank} ${person.lastName} ${person.firstName} ${person.mos ?? ''}`.toLowerCase().includes(query)
		);
	});
	const selected = $derived(candidates.filter((person) => checked.has(person.id)));
	const allVisibleChecked = $derived(visible.length > 0 && visible.every((person) => checked.has(person.id)));
	const tooMany = $derived(selected.length > ICT_IMPORT_MAX_RECORDS);
	const dirty = $derived(
		selected.length > 0 || taskId !== '' || completedAt !== opening.completedAt || method !== opening.method
	);
	const canSave = $derived(
		selectedTask !== null && completedAt !== '' && method !== '' && selected.length > 0 && !tooMany && !isSaving
	);

	function personName(person: Personnel): string {
		return `${person.rank} ${person.lastName}, ${person.firstName}`;
	}

	function toggle(personId: string, on: boolean): void {
		if (on) checked.add(personId);
		else checked.delete(personId);
	}

	function toggleVisible(): void {
		const on = !allVisibleChecked;
		for (const person of visible) toggle(person.id, on);
	}

	async function save(): Promise<void> {
		if (!canSave || !selectedTask) return;
		const chosenMethod = method as IctValidationMethod;
		const people = selected;
		isSaving = true;
		saveError = null;
		failures = [];
		try {
			const reply = await onSave(
				people.map((person) => ({
					personnelId: person.id,
					ictTaskId: selectedTask.id,
					completedAt,
					validationMethod: chosenMethod
				}))
			);
			if (disposed) return;
			if (reply.kind === 'refused') {
				saveError = reply.message;
				return;
			}
			if (reply.kind === 'unconfirmed') {
				saveError = CRITICAL_TASK_WRITE_UNCONFIRMED_MESSAGE;
				return;
			}
			const unsaved: typeof failures = [];
			let saved = 0;
			people.forEach((person, index) => {
				const result = reply.results[index];
				if (result && result.kind !== 'failed' && result.kind !== 'unconfirmed') {
					saved++;
					checked.delete(person.id);
					return;
				}
				const reason =
					result?.kind === 'failed'
						? result.reason
						: result?.kind === 'unconfirmed'
							? (result.reason ?? CRITICAL_TASK_WRITE_UNCONFIRMED_MESSAGE)
							: CRITICAL_TASK_WRITE_UNCONFIRMED_MESSAGE;
				unsaved.push({ id: person.id, name: personName(person), reason });
			});
			if (reply.kind === 'stopped') {
				saveError = reply.stop.kind === 'refused' ? reply.stop.message : CRITICAL_TASK_WRITE_UNCONFIRMED_MESSAGE;
			}
			if (saved > 0) rememberValidationMethod(chosenMethod);
			if (unsaved.length === 0 && !saveError) {
				toastStore.success(saved === 1 ? 'Completion saved' : `${saved} completions saved`);
				onClose();
				return;
			}
			failures = unsaved;
			if (saved > 0) toastStore.success(saved === 1 ? '1 completion saved' : `${saved} completions saved`);
		} catch (error) {
			if (!disposed) saveError = error instanceof Error && error.message ? error.message : 'Completions were not saved';
		} finally {
			if (!disposed) isSaving = false;
		}
	}
</script>

<AppDialog.Root open busy={isSaving} closeBlocked={dirty} {onClose}>
	<AppDialog.Content class="sm:max-w-xl">
		<AppDialog.Header>
			<AppDialog.Title>Record for several Soldiers</AppDialog.Title>
			<AppDialog.Description>Pick the task, date and method once, then select who completed it.</AppDialog.Description>
		</AppDialog.Header>

		<AppDialog.Body>
			{#if saveError || failures.length > 0}
				<Alert.Root variant="destructive" class="mb-4" role="alert">
					<Alert.Title>{failures.length > 0 ? 'Some completions were not saved' : 'Completions not saved'}</Alert.Title>
					<Alert.Description>
						{#if saveError}<p>{saveError}</p>{/if}
						{#if failures.length > 0}
							<ul class="grid gap-1">
								{#each failures as failure (failure.id)}
									<li>{failure.name}: {failure.reason}</li>
								{/each}
							</ul>
							<p>The Soldiers above are still selected. Fix the problem and save again.</p>
						{/if}
					</Alert.Description>
				</Alert.Root>
			{/if}
			<fieldset class="grid min-w-0 grid-cols-1 gap-4 *:min-w-0" disabled={isSaving}>
				<Field.Root>
					<Field.Label for="ict-bulk-task">Critical Task</Field.Label>
					<Combobox.Root items={taskOptions} bind:value={taskId} label="Critical Task" autoHighlight>
						<Combobox.Trigger id="ict-bulk-task" placeholder="Search task or title..." aria-label="Critical Task" />
						<Combobox.Content>
							<Combobox.Search placeholder="Search task or title..." />
							<Combobox.Empty>No critical tasks found.</Combobox.Empty>
							<Combobox.List />
						</Combobox.Content>
					</Combobox.Root>
				</Field.Root>

				<div class="grid grid-cols-1 gap-3 *:min-w-0 sm:grid-cols-2">
					<Field.Root>
						<Field.Label for="ict-bulk-date">Completion Date</Field.Label>
						<DatePicker id="ict-bulk-date" bind:value={completedAt} aria-label="Completion Date" />
					</Field.Root>
					<Field.Root>
						<Field.Label for="ict-bulk-method">Validation Method</Field.Label>
						<NativeSelect.Root id="ict-bulk-method" bind:value={method} aria-label="Validation Method">
							{#each methodOptions as option (option.value)}
								<NativeSelect.Option value={option.value}>{option.label}</NativeSelect.Option>
							{/each}
						</NativeSelect.Root>
					</Field.Root>
				</div>

				<Field.Set>
					<Field.Legend variant="label">
						{#if selectedTask}Soldiers ({selected.length} of {candidates.length} selected){:else}Soldiers{/if}
					</Field.Legend>
					{#if !selectedTask}
						<Field.Description>Choose a task to list the Soldiers it applies to.</Field.Description>
					{:else if candidates.length === 0}
						<Field.Description>No active Soldiers match this task's MOS.</Field.Description>
					{:else}
						{#if groupFilter}
							<NativeSelect.Root bind:value={groupId} aria-label="Group" class="w-full">
								{#each groupFilter.options as option (option.value)}
									<NativeSelect.Option value={option.value}>{option.label}</NativeSelect.Option>
								{/each}
							</NativeSelect.Root>
						{/if}
						<div class="flex items-center gap-2">
							<Input
								type="search"
								placeholder="Search Soldiers..."
								aria-label="Search Soldiers"
								bind:value={search}
								class="min-w-0 flex-1"
							/>
							<Button type="button" variant="outline" size="sm" onclick={toggleVisible} disabled={visible.length === 0}>
								{allVisibleChecked ? 'Clear' : 'Select all'}
							</Button>
						</div>
						{#if visible.length === 0}
							<Field.Description>No Soldiers match this search or group.</Field.Description>
						{/if}
						<ul class="grid gap-1">
							{#each visible as person (person.id)}
								<li>
									<Field.Root orientation="horizontal">
										<Checkbox
											id="ict-bulk-{person.id}"
											checked={checked.has(person.id)}
											onCheckedChange={(on) => toggle(person.id, on)}
										/>
										<Field.Label for="ict-bulk-{person.id}" class="min-w-0 flex-1">
											<span class="min-w-0 truncate">{personName(person)}</span>
											{#if person.mos}
												<span class="ml-auto shrink-0 text-xs text-muted-foreground">{person.mos}</span>
											{/if}
										</Field.Label>
									</Field.Root>
								</li>
							{/each}
						</ul>
					{/if}
					{#if tooMany}
						<Field.Error>Select at most {ICT_IMPORT_MAX_RECORDS} Soldiers at a time.</Field.Error>
					{/if}
				</Field.Set>
			</fieldset>
		</AppDialog.Body>

		<AppDialog.Footer>
			<Button variant="outline" type="button" onclick={onClose} disabled={isSaving}>Cancel</Button>
			<Button type="button" data-testid="ict-bulk-save" onclick={save} disabled={!canSave}>
				{isSaving ? 'Saving...' : selected.length > 0 ? `Record ${selected.length}` : 'Record'}
			</Button>
		</AppDialog.Footer>
	</AppDialog.Content>
</AppDialog.Root>
