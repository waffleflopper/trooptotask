import type { OnboardingStepProgress } from '../onboarding.types';

export class NoteDraft {
	stepId = $state<string | null>(null);
	text = $state('');
	saving = $state(false);
	#version = 0;

	get dirty() {
		return this.stepId !== null && this.text.trim() !== '';
	}

	open(stepId: string) {
		this.#version++;
		this.stepId = stepId;
		this.text = '';
		this.saving = false;
	}

	cancel() {
		this.#version++;
		this.stepId = null;
	}

	async save(step: OnboardingStepProgress, add: (step: OnboardingStepProgress, text: string) => Promise<boolean>) {
		const trimmed = this.text.trim();
		if (!trimmed) return;
		const version = this.#version;
		this.saving = true;
		const saved = await add(step, trimmed);
		if (version !== this.#version) return;
		this.saving = false;
		if (saved) this.stepId = null;
	}
}
