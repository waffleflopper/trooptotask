<script
	lang="ts"
	generics="C extends import('./types').ImportColumns, Refs extends import('./types').ImportReferences<C>, Change"
>
	import { onDestroy, untrack } from 'svelte';
	import { page } from '$app/state';
	import * as PageShell from '$lib/components/patterns/page-shell';
	import { ConfirmDialog } from '$lib/components/ui/confirm-dialog';
	import { toastStore } from '$lib/stores/toast.svelte';
	import { writeAddress } from '$lib/utils/addressWriter';
	import { confirmDiscard } from '$lib/web/unsavedWork.svelte';
	import { historyBack } from '$lib/utils/historyBack';
	import type { ImportLane } from './types';
	import { ImportSession } from './importSession.svelte';
	import { leaveMessage, STEPS, stepIndex, type FlowStep } from './flowTypes';
	import ImportStepper from './import-stepper.svelte';
	import ImportFlowSkeleton from './import-flow-skeleton.svelte';
	import FileStep from './steps/file-step.svelte';
	import ColumnsStep from './steps/columns-step.svelte';
	import ReviewStep from './steps/review-step.svelte';
	import DoneStep from './steps/done-step.svelte';

	let {
		lane,
		title,
		eyebrow,
		embedded = false
	}: {
		lane: ImportLane<C, Refs, Change> | null;
		title: string;
		eyebrow?: string;
		embedded?: boolean;
	} = $props();

	const session = new ImportSession<C, Refs, Change>(() => {
		if (!lane) throw new Error('The import lane is not loaded.');
		return lane;
	});

	const shownStep = $derived<FlowStep>(session.phase.step === 'committing' ? 'review' : session.phase.step);
	const historyStep = $derived<FlowStep>(page.state.importStep ?? 'file');

	$effect(() => {
		const step = shownStep;
		untrack(() => {
			const current = historyStep;
			if (step === current) return;
			const distance = stepIndex(step) - stepIndex(current);
			if (distance > 0) void writeAddress({ push: true, state: { importStep: step === 'file' ? undefined : step } });
			else historyBack(-distance);
		});
	});

	// invalidate() clears page.state but keeps the history entry, so only a new entry may change the step.
	let historyEntry: unknown;
	$effect(() => {
		void page.state;
		const step = historyStep;
		untrack(() => {
			const moved = history.state !== historyEntry;
			historyEntry = history.state;
			if (step === shownStep || step === 'done' || !moved) return;
			if (session.phase.step === 'committing') void writeAddress({ push: true, state: { importStep: 'review' } });
			else session.goTo(step);
		});
	});

	const discard = confirmDiscard(
		() => (session.phase.step === 'committing' ? 'saving' : session.dirty ? 'dirty' : 'clean'),
		false,
		() => toastStore.info('Your import is still saving. You can leave when it finishes.')
	);

	function back() {
		const previous = STEPS[stepIndex(shownStep) - 1]?.step;
		if (!previous || previous === 'done') return;
		if (historyStep === shownStep) historyBack();
		else session.goTo(previous);
	}

	onDestroy(() => session.startOver());
</script>

{#if embedded}
	<section class="grid min-w-0 gap-6" aria-labelledby="import-flow-heading">
		<PageShell.SectionHeader id="import-flow-heading" {title} {eyebrow} size="compact" ruled>
			{#snippet action()}
				<ImportStepper current={shownStep} />
			{/snippet}
		</PageShell.SectionHeader>
		{@render flow()}
	</section>
{:else}
	<PageShell.Root width="wide" class="pb-28 lg:pb-6">
		<PageShell.Header {title} {eyebrow} variant="display">
			{#snippet aside()}
				<ImportStepper current={shownStep} />
			{/snippet}
		</PageShell.Header>
		{@render flow()}
	</PageShell.Root>
{/if}

{#snippet flow()}
	<div class="@container min-w-0">
		{#if !lane}
			<ImportFlowSkeleton />
		{:else if session.phase.step === 'file'}
			<FileStep {session} />
		{:else if session.phase.step === 'columns'}
			<ColumnsStep {session} onBack={back} />
		{:else if session.phase.step === 'review' || session.phase.step === 'committing'}
			<ReviewStep {session} onBack={back} />
		{:else}
			<DoneStep {session} receipt={session.phase.receipt} />
		{/if}
	</div>
{/snippet}

{#if discard.open}
	<ConfirmDialog
		title="Leave this import?"
		message={leaveMessage(session.created)}
		confirmLabel="Leave import"
		cancelLabel="Keep importing"
		onConfirm={discard.confirm}
		onCancel={discard.cancel}
	/>
{/if}
