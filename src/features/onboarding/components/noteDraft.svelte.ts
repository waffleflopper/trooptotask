import type { OnboardingStepProgress } from '../onboarding.types';

type StepNote = { text: string; saving: boolean };

export class NoteDraft {
	steps = $state<Record<string, StepNote>>({});

	get saving() {
		return Object.values(this.steps).some((note) => note.saving);
	}

	isDirty(stepId: string) {
		return (this.steps[stepId]?.text.trim() ?? '') !== '';
	}

	open(stepId: string) {
		this.steps[stepId] ??= { text: '', saving: false };
	}

	cancel(stepId: string) {
		delete this.steps[stepId];
	}

	async save(step: OnboardingStepProgress, add: (step: OnboardingStepProgress, text: string) => Promise<boolean>) {
		const note = this.steps[step.id];
		const trimmed = note?.text.trim();
		if (!note || !trimmed) return;
		note.saving = true;
		const saved = await add(step, trimmed);
		if (this.steps[step.id] !== note) return;
		note.saving = false;
		if (saved) delete this.steps[step.id];
	}
}
