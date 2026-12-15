<script lang="ts">
	import { getAppShellContext } from '$features/app-shell';
	import { SetupStepPage, setSetupStepSupport, type SetupTrainingTypeEditorProps } from '$features/organization';
	import { loadTrainingTypeEditor, type LoadedTrainingTypeEditor } from '$features/training';
	import { getTrainingSuggestions } from '$features/training/contracts';
	import TrainingTypeEditor from '$features/training/components/TrainingTypeEditor.svelte';
	import SetupCalendarStep from './SetupCalendarStep.svelte';
	import SetupGroupsStep from './SetupGroupsStep.svelte';
	import SetupPersonnelStep from './SetupPersonnelStep.svelte';
	import SetupRanksStep from './SetupRanksStep.svelte';

	let { data } = $props();
	const org = getAppShellContext();
	let catalog = $state.raw<LoadedTrainingTypeEditor | null>(null);
	let latest: Promise<LoadedTrainingTypeEditor> | undefined;
	setSetupStepSupport({
		access: org,
		trainingSuggestions: getTrainingSuggestions,
		trainingTypes: {
			async load() {
				const request = (latest = loadTrainingTypeEditor(org));
				const loaded = await request;
				if (request === latest) catalog = loaded;
				return loaded.trainingTypes;
			},
			editor: trainingTypeEditor
		}
	});
</script>

{#snippet trainingTypeEditor(props: SetupTrainingTypeEditorProps)}
	{#if catalog}
		<TrainingTypeEditor {catalog} {...props} />
	{/if}
{/snippet}

<SetupStepPage
	orgName={data.orgName}
	delivered={{
		groups: SetupGroupsStep,
		ranks: SetupRanksStep,
		personnel: SetupPersonnelStep,
		calendar: SetupCalendarStep
	}}
/>
