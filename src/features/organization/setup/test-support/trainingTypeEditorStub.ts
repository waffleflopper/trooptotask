import { createRawSnippet } from 'svelte';
import type { SetupTrainingTypeEditorProps } from '../featureStepSupport';

export const trainingTypeEditorStub = createRawSnippet((props: () => SetupTrainingTypeEditorProps) => ({
	render: () => `<div role="dialog" aria-label="Training type editor" data-type-id="${props().typeId ?? ''}"></div>`
}));
