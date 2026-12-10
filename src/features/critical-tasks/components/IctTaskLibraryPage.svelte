<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { beforeNavigate, goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import * as Alert from '$lib/components/ui/alert';
	import { Button } from '$lib/components/ui/button';
	import { ConfirmDialog } from '$lib/components/ui/confirm-dialog';
	import * as Empty from '$lib/components/ui/empty';
	import * as Field from '$lib/components/ui/field';
	import { Input } from '$lib/components/ui/input';
	import { Spinner } from '$lib/components/ui/spinner';
	import { Textarea } from '$lib/components/ui/textarea';
	import {
		WorkspaceToolbar,
		type ToolbarItem,
		type WorkspaceToolbarProps
	} from '$lib/components/patterns/workspace-toolbar';
	import {
		ICT_TASK_CODE_EXISTS_MESSAGE,
		ICT_TASK_MOVE_UNSUPPORTED_MESSAGE,
		type CriticalTasksPageAccess,
		type CriticalTasksSettings
	} from '../contracts';
	import CriticalTasksDefaults from '$features/critical-tasks/components/CriticalTasksDefaults.svelte';
	import { toastStore } from '$lib/stores/toast.svelte';
	import { staysOnPage } from '$lib/utils/staysOnPage';
	import { ictTasksStore } from '$features/critical-tasks/stores/ictTasks.svelte';
	import { requestArchivedCompletionsRefresh } from '$features/critical-tasks/criticalTasksWorkspaceRefresh.svelte';
	import { personnelIctCompletionsStore } from '$features/critical-tasks/stores/personnelIctCompletions.svelte';
	import type { IctTask } from '$features/critical-tasks/criticalTasks.types';
	import { criticalTasksConfigureLibraryAffordance } from '$features/critical-tasks/utils/criticalTasksPolicy';
	import {
		countCompletionRecordsForTask,
		formatMosApplicability,
		getActiveIctTasksForLibrary,
		getArchivedIctTasksForLibrary,
		isIctTaskApplicableToMos,
		parseMosApplicabilityInput,
		planIctTaskMove
	} from '$features/critical-tasks/utils/ictTaskLibrary';

	interface Props {
		org: CriticalTasksPageAccess;
		importHref: string;
		data: {
			orgId: string;
			[key: string]: unknown;
		};
		settings: CriticalTasksSettings | null | undefined;
	}

	let { data, org, importHref, settings }: Props = $props();

	const orgId = $derived(data.orgId);
	const configureLibraryAffordance = $derived(criticalTasksConfigureLibraryAffordance(org));
	const canViewLibrary = $derived(configureLibraryAffordance.visible);
	const canManage = $derived(configureLibraryAffordance.allowed);

	const storesHydratedForOrg = $derived(ictTasksStore.orgId === orgId && personnelIctCompletionsStore.orgId === orgId);
	const loading = $derived(!storesHydratedForOrg);

	let selectedTaskId = $state<string | null>(null);
	let creating = $state(false);
	let editing = $state(false);
	let saving = $state(false);
	let reordering = $state(false);
	let formError = $state('');
	let fieldErrors = $state<{ taskCode?: string; title?: string; expirationMonths?: string; sortOrder?: string }>({});
	let taskCodeInput = $state<HTMLInputElement | null>(null);
	let titleInput = $state<HTMLInputElement | null>(null);
	let editButton = $state<HTMLButtonElement | null>(null);
	let expirationInput = $state<HTMLInputElement | null>(null);
	let sortOrderInput = $state<HTMLInputElement | null>(null);
	let saveButton = $state<HTMLButtonElement | null>(null);
	let pageRoot = $state<HTMLElement | null>(null);
	let confirmArchive = $state<IctTask | null>(null);
	let defaultsOpen = $state(false);
	let taskStatusFilter = $state<'active' | 'archived'>('active');
	let taskSearch = $state('');
	let selectedMos = $state('');

	let formTaskCode = $state('');
	let formTitle = $state('');
	let formDescription = $state('');
	let formCategory = $state('');
	let formMos = $state('');
	let formExpirationMonths = $state('');
	let formSortOrder = $state('0');
	let formBaseline = $state('');
	let leaving = false;
	let discardTarget = $state.raw<{ url: URL; delta?: number } | null>(null);
	let lastOrgId = $state('');
	let active = true;
	let scopeGeneration = 0;
	onDestroy(() => {
		active = false;
		scopeGeneration += 1;
	});
	function isCurrentRequest(requestOrgId: string, generation: number): boolean {
		return active && orgId === requestOrgId && scopeGeneration === generation;
	}

	const activeTasks = $derived(getActiveIctTasksForLibrary(ictTasksStore.items));
	const archivedTasks = $derived(getArchivedIctTasksForLibrary(ictTasksStore.items));
	const visibleTasks = $derived(taskStatusFilter === 'active' ? activeTasks : archivedTasks);
	const selectedTask = $derived(
		selectedTaskId ? (visibleTasks.find((task) => task.id === selectedTaskId) ?? null) : null
	);
	const mosFilterOptions = $derived.by(() => {
		const mosValues: string[] = [];
		for (const task of visibleTasks) {
			for (const mos of task.mos) {
				const normalized = mos.trim().toUpperCase();
				if (normalized && !mosValues.includes(normalized)) {
					mosValues.push(normalized);
				}
			}
		}

		return mosValues
			.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }))
			.map((mos) => ({ value: mos, label: mos }));
	});
	const toolbarMosFilterOptions = $derived([{ value: '', label: 'All MOS' }, ...mosFilterOptions]);
	const filtersActive = $derived(Boolean(taskSearch.trim() || selectedMos || taskStatusFilter !== 'active'));
	const filteredTasks = $derived(
		visibleTasks.filter((task) => matchesTaskSearch(task, taskSearch) && matchesSelectedMos(task))
	);
	const taskStatusOptions = [
		{ value: 'active', label: 'Active' },
		{ value: 'archived', label: 'Archived' }
	];
	const canReorderTasks = $derived(
		canManage && taskStatusFilter === 'active' && !editing && !creating && !filtersActive
	);
	const toolbarItems = $derived.by<ToolbarItem[]>(() => {
		const items: ToolbarItem[] = [
			{
				kind: 'view',
				id: 'status',
				label: 'Filter ICT tasks by status',
				options: taskStatusOptions,
				value: taskStatusFilter,
				onValueChange: (value) => (taskStatusFilter = value as 'active' | 'archived')
			},
			{
				kind: 'select',
				id: 'mos',
				label: 'MOS',
				options: toolbarMosFilterOptions,
				value: selectedMos,
				defaultValue: '',
				onValueChange: (value) => (selectedMos = value)
			}
		];

		if (filtersActive) {
			items.push({ kind: 'action', id: 'clear-filters', label: 'Clear filters', onclick: clearTaskFilters });
		}

		if (canManage) {
			items.push({
				kind: 'action',
				id: 'import',
				label: 'Import',
				href: importHref,
				icon: 'upload',
				disabled: loading || creating || editing,
				disabledReason: loading ? 'Critical Tasks are still loading.' : undefined
			});
			items.push({
				kind: 'action',
				id: 'defaults',
				label: 'Defaults',
				icon: 'sliders',
				onclick: () => (defaultsOpen = true),
				disabled: loading || !settings || creating || editing,
				disabledReason: loading
					? 'Critical Tasks are still loading.'
					: creating || editing
						? 'Save or cancel the task first.'
						: undefined
			});
		}

		return items;
	});

	const toolbarSearch = $derived({
		label: 'Search',
		placeholder: 'Search task number or title...',
		value: taskSearch,
		onValueChange: (value: string) => (taskSearch = value)
	} satisfies NonNullable<WorkspaceToolbarProps['search']>);

	const toolbarPrimary = $derived<WorkspaceToolbarProps['primary']>(
		canManage
			? {
					kind: 'action',
					id: 'new-task',
					label: 'New Task',
					onclick: startCreate,
					icon: 'clipboard-check',
					disabled: loading || creating || editing,
					disabledReason: loading ? 'Critical Tasks are still loading.' : undefined
				}
			: undefined
	);

	function toolbarControlOrMore(id: string): HTMLElement | null | undefined {
		const row = pageRoot?.querySelector('[data-toolbar-row]');
		return (
			row?.querySelector<HTMLElement>(`[data-toolbar-item="${id}"] button`) ??
			row?.querySelector<HTMLElement>('[data-toolbar-more] button')
		);
	}

	async function returnFocusToDefaults() {
		await tick();
		toolbarControlOrMore('defaults')?.focus();
	}

	$effect(() => {
		if (selectedMos && !mosFilterOptions.some((option) => option.value === selectedMos)) {
			selectedMos = '';
		}
	});

	$effect(() => {
		if (!lastOrgId) {
			lastOrgId = orgId;
			return;
		}
		if (lastOrgId === orgId) return;
		lastOrgId = orgId;
		scopeGeneration += 1;
		selectedTaskId = null;
		creating = false;
		editing = false;
		saving = false;
		reordering = false;
		confirmArchive = null;
		defaultsOpen = false;
		taskStatusFilter = 'active';
		taskSearch = '';
		selectedMos = '';
		formTaskCode = '';
		formTitle = '';
		formDescription = '';
		formCategory = '';
		formMos = '';
		formExpirationMonths = '';
		formSortOrder = '0';
		formError = '';
		fieldErrors = {};
	});

	$effect(() => {
		if (selectedTaskId && !visibleTasks.some((task) => task.id === selectedTaskId)) {
			selectedTaskId = null;
		}

		if (!creating && !selectedTaskId && filteredTasks[0]) {
			selectedTaskId = filteredTasks[0].id;
		}
	});

	function matchesTaskSearch(task: Pick<IctTask, 'taskCode' | 'title' | 'category'>, query: string): boolean {
		const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
		if (terms.length === 0) return true;

		const searchable = `${task.taskCode} ${task.title} ${task.category ?? ''}`.toLowerCase();
		return terms.every((term) => searchable.includes(term));
	}

	function matchesSelectedMos(task: Pick<IctTask, 'mos'>): boolean {
		if (!selectedMos) return true;
		return isIctTaskApplicableToMos(task, selectedMos);
	}

	function formatTaskListMeta(task: Pick<IctTask, 'category' | 'mos'>): string {
		const mosLabel = formatMosApplicability(task.mos);
		const category = task.category?.trim();
		return category ? `${category} / ${mosLabel}` : mosLabel;
	}

	function clearTaskFilters() {
		taskStatusFilter = 'active';
		taskSearch = '';
		selectedMos = '';
	}

	function selectTask(taskId: string) {
		if (creating || editing) return;
		selectedTaskId = taskId;
	}

	function nextSortOrder(): number {
		if (activeTasks.length === 0) return 0;
		return Math.max(...activeTasks.map((task) => task.sortOrder)) + 1;
	}

	const formSnapshot = () =>
		JSON.stringify([
			formTaskCode,
			formTitle,
			formDescription,
			formCategory,
			formMos,
			formExpirationMonths,
			formSortOrder
		]);
	const formDirty = $derived((creating || editing) && formSnapshot() !== formBaseline);

	beforeNavigate((navigation) => {
		if (leaving || !formDirty || staysOnPage(navigation)) return;
		navigation.cancel();
		if (navigation.willUnload || !navigation.to) return;
		discardTarget = {
			url: navigation.to.url,
			delta: navigation.type === 'popstate' ? navigation.delta : undefined
		};
	});

	async function leaveDiscarding(target: { url: URL; delta?: number }) {
		leaving = true;
		if (target.delta) history.go(target.delta);
		else await goto(resolve((target.url.pathname + target.url.search) as '/'), { replace: true });
	}

	function resetForm(task?: IctTask) {
		formError = '';
		fieldErrors = {};
		formTaskCode = task?.taskCode ?? '';
		formTitle = task?.title ?? '';
		formDescription = task?.description ?? '';
		formCategory = task?.category ?? '';
		formMos = task ? task.mos.join(', ') : '';
		formExpirationMonths = task?.expirationMonths == null ? '' : String(task.expirationMonths);
		formSortOrder = String(task?.sortOrder ?? nextSortOrder());
		formBaseline = formSnapshot();
	}

	async function startCreate() {
		if (!canManage || loading) return;
		taskStatusFilter = 'active';
		selectedTaskId = null;
		resetForm();
		creating = true;
		editing = false;
		await tick();
		taskCodeInput?.focus();
	}

	async function startEdit() {
		if (!selectedTask || !canManage || selectedTask.archivedAt) return;
		resetForm(selectedTask);
		editing = true;
		creating = false;
		await tick();
		taskCodeInput?.focus();
	}

	async function cancelEdit() {
		const wasCreating = creating;
		creating = false;
		editing = false;
		saving = false;
		formError = '';
		fieldErrors = {};
		await tick();
		(wasCreating ? toolbarControlOrMore('new-task') : editButton)?.focus();
	}

	function parseWholeNumber(value: string, min: number): number | null {
		const trimmed = value.trim();
		return /^\d+$/.test(trimmed) && Number(trimmed) >= min ? Number(trimmed) : null;
	}

	function normalizeOptionalText(value: string): string | null {
		return value.trim() || null;
	}

	function handleExpirationInput(event: Event) {
		formExpirationMonths = (event.currentTarget as HTMLInputElement).value;
	}

	function handleSortOrderInput(event: Event) {
		formSortOrder = (event.currentTarget as HTMLInputElement).value;
	}

	async function saveTask(event?: SubmitEvent) {
		event?.preventDefault();
		if (!canManage || saving) return;

		formError = '';
		const unparsableNumber = expirationInput?.validity.badInput;
		const usesDefaultExpiration = !formExpirationMonths.trim() && !unparsableNumber;
		const expirationMonths = usesDefaultExpiration ? null : parseWholeNumber(formExpirationMonths, 1);
		const sortOrder = parseWholeNumber(formSortOrder, 0);
		fieldErrors = {
			taskCode: formTaskCode.trim() ? undefined : 'Task code is required',
			title: formTitle.trim() ? undefined : 'Title is required',
			expirationMonths:
				usesDefaultExpiration || expirationMonths !== null
					? undefined
					: 'Enter a whole number of months, 1 or more, or leave blank for the Organization default',
			sortOrder: sortOrder === null ? 'Enter a whole number, 0 or more' : undefined
		};
		const firstInvalid = (
			[
				[fieldErrors.taskCode, taskCodeInput],
				[fieldErrors.title, titleInput],
				[fieldErrors.expirationMonths, expirationInput],
				[fieldErrors.sortOrder, sortOrderInput]
			] as const
		).find(([error]) => error);
		if (firstInvalid || sortOrder === null) {
			await tick();
			firstInvalid?.[1]?.focus();
			return;
		}

		const requestOrgId = orgId;
		const generation = scopeGeneration;
		saving = true;
		try {
			const payload = {
				taskCode: formTaskCode.trim().toUpperCase(),
				title: formTitle.trim(),
				description: normalizeOptionalText(formDescription),
				category: normalizeOptionalText(formCategory),
				mos: parseMosApplicabilityInput(formMos),
				expirationMonths,
				sortOrder,
				archivedAt: null
			};

			if (creating) {
				const created = await ictTasksStore.add(payload as Omit<IctTask, 'id'>);
				if (!isCurrentRequest(requestOrgId, generation)) return;
				if (created) selectedTaskId = created.id;
				creating = false;
			} else if (selectedTaskId) {
				const updated = await ictTasksStore.updateOrThrow(selectedTaskId, payload);
				if (!isCurrentRequest(requestOrgId, generation)) return;
				if (!updated) {
					throw new Error('Could not save task changes');
				}
			}
			editing = false;
		} catch (error) {
			if (isCurrentRequest(requestOrgId, generation)) {
				const message = error instanceof Error ? error.message : 'Could not save task';
				if (message === ICT_TASK_CODE_EXISTS_MESSAGE) fieldErrors = { taskCode: message };
				else formError = message;
			}
		} finally {
			if (isCurrentRequest(requestOrgId, generation)) saving = false;
		}
		if (fieldErrors.taskCode || formError) {
			await tick();
			(fieldErrors.taskCode ? taskCodeInput : saveButton)?.focus();
		}
	}

	async function patchTask(taskId: string, patch: Partial<Omit<IctTask, 'id'>>): Promise<string | null> {
		try {
			return (await ictTasksStore.updateOrThrow(taskId, patch)) ? null : 'Could not save task changes';
		} catch (error) {
			return error instanceof Error && error.message.trim() ? error.message : 'Could not save task changes';
		}
	}

	async function archiveTask(taskId: string) {
		if (!canManage) return;
		const requestOrgId = orgId;
		const generation = scopeGeneration;
		const failure = await patchTask(taskId, { archivedAt: new Date().toISOString() });
		if (!isCurrentRequest(requestOrgId, generation)) return;
		if (failure) {
			toastStore.error(failure);
			return;
		}
		if (selectedTaskId === taskId) selectedTaskId = null;
		confirmArchive = null;
	}

	async function restoreTask(taskId: string) {
		if (!canManage) return;
		const requestOrgId = orgId;
		const generation = scopeGeneration;
		requestArchivedCompletionsRefresh();
		const failure = await patchTask(taskId, { archivedAt: null });
		if (!isCurrentRequest(requestOrgId, generation)) return;
		if (failure) {
			toastStore.error(failure);
			return;
		}
		taskStatusFilter = 'active';
		selectedTaskId = taskId;
	}

	async function moveTask(index: number, direction: -1 | 1, pressed: HTMLElement) {
		const plan = planIctTaskMove(activeTasks, index, direction);
		if (!canManage || reordering) return;
		if (plan.status === 'unsupported') {
			toastStore.error(ICT_TASK_MOVE_UNSUPPORTED_MESSAGE);
			return;
		}
		const { changes } = plan;
		if (changes.length === 0) return;
		const moveButtons = [...(pressed.parentElement?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
		const focusCandidates = moveButtons.sort((a, b) => Number(b === pressed) - Number(a === pressed));
		const requestOrgId = orgId;
		const generation = scopeGeneration;

		reordering = true;
		let failure: string | null = null;
		try {
			await ictTasksStore.reorder(changes);
		} catch (error) {
			failure = error instanceof Error && error.message.trim() ? error.message : 'Could not move the task';
		}
		if (!isCurrentRequest(requestOrgId, generation)) return;
		reordering = false;
		if (failure) toastStore.error(failure);
		await tick();
		focusCandidates.find((button) => button.isConnected && !button.disabled)?.focus();
	}

	function completionCount(taskId: string): number {
		return countCompletionRecordsForTask(personnelIctCompletionsStore.items, taskId);
	}

	function archiveMessage(task: IctTask): string {
		const count = completionCount(task.id);
		const label = count === 1 ? 'personnel completion record is' : 'personnel completion records are';
		return `${count} ${label} tied to this task. Archiving hides it from the active library, matrix, and new logging flows without deleting history.`;
	}

	function formatArchivedAt(value: string | null): string {
		if (!value) return 'Not archived';
		const date = new Date(value);
		if (Number.isNaN(date.getTime())) return value;
		return new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' }).format(date);
	}

	function confirmArchiveTask() {
		if (!confirmArchive) return;
		return archiveTask(confirmArchive.id);
	}
</script>

<svelte:head>
	<title>ICT Task Library - Troop to Task</title>
</svelte:head>

{#if !canViewLibrary}
	<section class="p-6" aria-labelledby="library-restricted-title">
		<h2 id="library-restricted-title" class="text-2xl font-semibold text-foreground">Access Restricted</h2>
		<p class="text-muted-foreground">Critical Tasks configure access is required to manage ICT task definitions.</p>
	</section>
{:else}
	<div class="flex flex-col gap-4 p-4" bind:this={pageRoot}>
		<WorkspaceToolbar
			ariaLabel="ICT task library controls"
			items={toolbarItems}
			search={toolbarSearch}
			primary={toolbarPrimary}
		/>

		{#if loading}
			<section
				class="flex items-center justify-center gap-2 p-6 text-muted-foreground"
				aria-live="polite"
				role="status"
				aria-label="Loading ICT task library"
			>
				<Spinner />
				<p>Loading ICT task library...</p>
			</section>
		{:else}
			<div class="grid gap-5 lg:grid-cols-[minmax(290px,360px)_minmax(0,1fr)]">
				<section
					class="flex min-h-0 flex-col gap-4 rounded-lg border bg-card p-5 text-card-foreground"
					aria-labelledby="task-library-title"
				>
					<div class="flex items-center justify-between gap-3 border-b pb-4">
						<h3 id="task-library-title" class="text-lg font-semibold">
							{taskStatusFilter === 'active' ? 'Active Tasks' : 'Archived Tasks'}
						</h3>
					</div>

					{#if visibleTasks.length === 0 && !creating}
						<Empty.Root>
							<Empty.Header>
								<Empty.Title level={4}>
									{taskStatusFilter === 'active' ? 'No active ICT tasks.' : 'No archived ICT tasks.'}
								</Empty.Title>
								<Empty.Description>
									{taskStatusFilter === 'active'
										? 'Add task definitions to begin tracking ICTL readiness.'
										: 'Restore a task after archiving when you need it back in the active library.'}
								</Empty.Description>
							</Empty.Header>
							{#if canManage}
								<Empty.Content>
									<Button type="button" onclick={startCreate}>New Task</Button>
								</Empty.Content>
							{/if}
						</Empty.Root>
					{:else if visibleTasks.length > 0 && filteredTasks.length === 0}
						<Empty.Root>
							<Empty.Header>
								<Empty.Title level={4}>No ICT tasks match the current filters.</Empty.Title>
							</Empty.Header>
							<Empty.Content>
								<Button variant="outline" type="button" onclick={clearTaskFilters}>Clear filters</Button>
							</Empty.Content>
						</Empty.Root>
					{:else}
						<ul class="grid gap-2" aria-label="ICT task library">
							{#each filteredTasks as task, index (task.id)}
								<li
									class={[
										'flex items-stretch gap-2 rounded-lg border bg-background',
										selectedTaskId === task.id && !creating && 'border-primary bg-primary/5'
									]}
								>
									<Button
										variant="ghost"
										size="none"
										class="grid h-auto min-w-0 flex-1 items-start justify-start gap-1 rounded-r-none p-3 text-left font-normal whitespace-normal"
										aria-pressed={selectedTaskId === task.id && !creating}
										onclick={() => selectTask(task.id)}
									>
										<span class="font-mono text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground"
											>{task.taskCode}</span
										>
										<span class="truncate text-sm font-medium text-foreground">{task.title}</span>
										<span class="truncate text-xs text-muted-foreground">{formatTaskListMeta(task)}</span>
									</Button>
									{#if canReorderTasks}
										<div class="flex flex-col justify-center gap-1 p-2" aria-label="Reorder {task.taskCode}">
											<Button
												variant="ghost"
												size="icon-sm"
												type="button"
												onclick={(event) => moveTask(index, -1, event.currentTarget)}
												disabled={reordering || index === 0}
												aria-label="Move {task.taskCode} up">▲</Button
											>
											<Button
												variant="ghost"
												size="icon-sm"
												type="button"
												onclick={(event) => moveTask(index, 1, event.currentTarget)}
												disabled={reordering || index === activeTasks.length - 1}
												aria-label="Move {task.taskCode} down">▼</Button
											>
										</div>
									{/if}
								</li>
							{/each}
						</ul>
					{/if}
				</section>

				<section
					class="flex min-h-0 flex-col gap-4 rounded-lg border bg-card p-5 text-card-foreground"
					aria-label="ICT task details"
				>
					{#if creating || editing}
						<form class="flex flex-col gap-4" novalidate onsubmit={saveTask}>
							<h3 class="text-lg font-semibold">{creating ? 'New ICT Task' : 'Edit ICT Task'}</h3>

							<div class="grid gap-4 md:grid-cols-2">
								<Field.Root>
									<Field.Label for="ict-task-code">Task code</Field.Label>
									<Input id="ict-task-code" type="text" bind:value={formTaskCode} bind:ref={taskCodeInput} required />
									{#if fieldErrors.taskCode}<Field.Error>{fieldErrors.taskCode}</Field.Error>{/if}
								</Field.Root>

								<Field.Root>
									<Field.Label for="ict-task-title">Title</Field.Label>
									<Input id="ict-task-title" type="text" bind:value={formTitle} bind:ref={titleInput} required />
									{#if fieldErrors.title}<Field.Error>{fieldErrors.title}</Field.Error>{/if}
								</Field.Root>

								<Field.Root class="md:col-span-2">
									<Field.Label for="ict-task-description">Description</Field.Label>
									<Textarea
										id="ict-task-description"
										rows={3}
										bind:value={formDescription}
										placeholder="Optional task context"
									/>
								</Field.Root>

								<Field.Root class="md:col-span-2">
									<Field.Label for="ict-task-category">Category</Field.Label>
									<Input
										id="ict-task-category"
										type="text"
										bind:value={formCategory}
										placeholder="Optional local task category"
									/>
									<Field.Description
										>Free text for your unit terminology, such as Casualty Care or Crew Drills.</Field.Description
									>
								</Field.Root>

								<Field.Root class="md:col-span-2">
									<Field.Label for="ict-task-mos">MOS applicability</Field.Label>
									<Input
										id="ict-task-mos"
										type="text"
										bind:value={formMos}
										placeholder="68W, 18D. Leave blank for all MOSs."
									/>
									<Field.Description>Leave blank for all MOSs.</Field.Description>
								</Field.Root>

								<Field.Root>
									<Field.Label for="ict-task-expiration">Expiration override</Field.Label>
									<Input
										id="ict-task-expiration"
										type="number"
										min="1"
										value={formExpirationMonths}
										oninput={handleExpirationInput}
										bind:ref={expirationInput}
										placeholder="Org default"
									/>
									{#if fieldErrors.expirationMonths}<Field.Error>{fieldErrors.expirationMonths}</Field.Error>{/if}
								</Field.Root>

								<Field.Root>
									<Field.Label for="ict-task-sort">Sort order</Field.Label>
									<Input
										id="ict-task-sort"
										type="number"
										min="0"
										value={formSortOrder}
										oninput={handleSortOrderInput}
										bind:ref={sortOrderInput}
									/>
									{#if fieldErrors.sortOrder}<Field.Error>{fieldErrors.sortOrder}</Field.Error>{/if}
								</Field.Root>
							</div>

							{#if formError}
								<Alert.Root variant="destructive">
									<Alert.Title>Task save needs attention</Alert.Title>
									<Alert.Description>{formError}</Alert.Description>
								</Alert.Root>
							{/if}
							<div class="flex flex-wrap justify-end gap-2">
								<Button variant="outline" size="sm" type="button" onclick={cancelEdit}>Cancel</Button>
								<Button size="sm" type="submit" disabled={saving} bind:ref={saveButton}>
									{#if saving}<Spinner />{/if}
									{creating ? 'Create Task' : 'Save Changes'}
								</Button>
							</div>
						</form>
					{:else if selectedTask}
						<div class="flex flex-col gap-4">
							<div class="flex items-start justify-between gap-3">
								<div>
									<span class="font-mono text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground"
										>{selectedTask.taskCode}</span
									>
									<h3 class="text-lg font-semibold text-foreground">{selectedTask.title}</h3>
								</div>
								{#if canManage && !selectedTask.archivedAt}
									<Button variant="outline" size="sm" type="button" onclick={startEdit} bind:ref={editButton}
										>Edit</Button
									>
								{/if}
							</div>

							{#if selectedTask.description}
								<p class="text-sm text-muted-foreground">{selectedTask.description}</p>
							{/if}

							<dl class="grid gap-3 md:grid-cols-2">
								<div class="rounded-lg border bg-muted/30 p-3">
									<dt>Category</dt>
									<dd>{selectedTask.category ?? 'Not set'}</dd>
								</div>
								<div class="rounded-lg border bg-muted/30 p-3">
									<dt>MOS applicability</dt>
									<dd>{formatMosApplicability(selectedTask.mos)}</dd>
								</div>
								<div class="rounded-lg border bg-muted/30 p-3">
									<dt>Expiration override</dt>
									<dd>{selectedTask.expirationMonths ? `${selectedTask.expirationMonths} months` : 'Org default'}</dd>
								</div>
								<div class="rounded-lg border bg-muted/30 p-3">
									<dt>Sort order</dt>
									<dd>{selectedTask.sortOrder}</dd>
								</div>
								<div class="rounded-lg border bg-muted/30 p-3">
									<dt>Completion history</dt>
									<dd>{completionCount(selectedTask.id)} records</dd>
								</div>
								{#if selectedTask.archivedAt}
									<div class="rounded-lg border bg-muted/30 p-3">
										<dt>Archived</dt>
										<dd>{formatArchivedAt(selectedTask.archivedAt)}</dd>
									</div>
								{/if}
							</dl>

							{#if canManage}
								<div class="flex flex-wrap gap-2">
									{#if selectedTask.archivedAt}
										<Button variant="outline" size="sm" type="button" onclick={() => restoreTask(selectedTask.id)}>
											Restore Task
										</Button>
									{:else}
										<Button
											variant="destructive"
											size="sm"
											type="button"
											onclick={() => (confirmArchive = selectedTask)}
										>
											Archive Task
										</Button>
									{/if}
								</div>
							{/if}
						</div>
					{:else}
						<Empty.Root>
							<Empty.Header>
								<Empty.Title level={3}>Select an ICT task to view details.</Empty.Title>
							</Empty.Header>
						</Empty.Root>
					{/if}
				</section>
			</div>
		{/if}
	</div>
{/if}

{#if canManage && settings}
	<CriticalTasksDefaults {orgId} {settings} bind:open={defaultsOpen} onClose={returnFocusToDefaults} />
{/if}

{#if confirmArchive}
	<ConfirmDialog
		title="Archive ICT Task"
		message={archiveMessage(confirmArchive)}
		confirmLabel="Archive Task"
		variant="default"
		onConfirm={confirmArchiveTask}
		onCancel={() => (confirmArchive = null)}
	/>
{/if}

{#if discardTarget}
	{@const target = discardTarget}
	<ConfirmDialog
		title="Discard task changes?"
		message="You have unsaved changes to this ICT task. Leaving discards them."
		confirmLabel="Discard changes"
		cancelLabel="Keep editing"
		onConfirm={() => void leaveDiscarding(target)}
		onCancel={() => (discardTarget = null)}
	/>
{/if}
