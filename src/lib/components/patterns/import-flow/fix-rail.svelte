<script lang="ts" generics="C extends ImportColumns, Refs extends ImportReferences<C>, Change">
	import type { FlowSession } from './flowTypes';
	import type { ImportColumns, ImportReferences, QuestionKey } from './types';
	import RailQuestion from './rail-question.svelte';

	let {
		session,
		onCreate
	}: {
		session: FlowSession<C, Refs, Change>;
		onCreate: (key: QuestionKey, name: string) => Promise<{ refused: string } | null>;
	} = $props();

	const questions = $derived(session.review.questions);
</script>

{#if questions.length}
	<aside class="grid grid-cols-1 content-start gap-3" aria-labelledby="import-rail-heading">
		<h2 id="import-rail-heading" class="eyebrow font-semibold">Fix once, apply to every row</h2>
		{#each questions as question (question.key)}
			<RailQuestion
				{question}
				noun={(question.reference && session.lane.references[question.reference]?.label) || 'value'}
				creating={session.creating.has(question.key)}
				onAnswer={(answer) => session.answer(question.key, answer)}
				onCreate={(name) => onCreate(question.key, name)}
			/>
		{/each}
	</aside>
{/if}
