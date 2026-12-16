// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClientAccess } from '$lib/access/clientAccess';
import { createCapabilityMap } from '$lib/access/memberAccessShape';
import { OnboardingPageContext } from '$features/onboarding/contexts/OnboardingPageContext.svelte';
import type { OnboardingStepProgress, PersonnelOnboarding } from '$features/onboarding/onboarding.types';
import { onboardingStore } from '$features/onboarding/stores/onboarding.svelte';
import OnboardingActiveView from '$features/onboarding/components/OnboardingActiveView.svelte';

vi.mock('$app/navigation', () => ({
	goto: vi.fn(),
	invalidate: vi.fn(),
	invalidateAll: vi.fn(),
	replaceState: vi.fn()
}));

function step(id: string, stepName: string, sortOrder: number): OnboardingStepProgress {
	return {
		id,
		onboardingId: 'ob-1',
		stepName,
		stepType: 'checkbox',
		trainingTypeId: null,
		stages: null,
		sortOrder,
		completed: false,
		currentStage: null,
		notes: [],
		templateStepId: null,
		active: true,
		progressChangedAt: '2026-12-01T00:00:00Z'
	};
}

const packet: PersonnelOnboarding = {
	id: 'ob-1',
	personnelId: 'p-1',
	startedAt: '2026-12-01T00:00:00Z',
	completedAt: null,
	cancelledAt: null,
	status: 'in_progress',
	steps: [step('s-orientation', 'Orientation', 1), step('s-paperwork', 'Paperwork', 2)],
	templateId: null
};

function renderPacket() {
	const ctx = new OnboardingPageContext({ open: vi.fn(), close: vi.fn() } as never, {
		orgId: 'org-1',
		orgUrlSegment: 'org-1',
		...createClientAccess({ membershipRole: 'owner', capabilityMap: createCapabilityMap('configure') })
	});
	const addNote = vi.spyOn(ctx, 'handleAddNote').mockResolvedValue(true);
	render(OnboardingActiveView, { props: { ctx, typicalDaysToFinish: null } });
	return { addNote };
}

async function openPacket() {
	await fireEvent.click(document.querySelector<HTMLElement>('[data-onboarding-id="ob-1"]')!);
}

const noteBox = (stepName: string) => screen.queryByLabelText<HTMLTextAreaElement>(`Note for ${stepName}`);

async function openStep(stepName: string) {
	await fireEvent.click(screen.getByRole('button', { name: stepName, expanded: false }));
}

async function writeNote(stepName: string, text: string) {
	await fireEvent.click(screen.getByRole('button', { name: 'Add note' }));
	await fireEvent.input(noteBox(stepName)!, { target: { value: text } });
}

beforeEach(() => {
	history.replaceState(null, '', '/org/org-1/onboarding');
	onboardingStore.load([structuredClone(packet)], 'org-1');
});

afterEach(() => {
	cleanup();
	onboardingStore.load([], 'org-test-reset');
	vi.restoreAllMocks();
});

describe('onboarding close packet guard', () => {
	it("stays hidden after another step's note saves while a typed note remains", async () => {
		renderPacket();
		await openPacket();
		await writeNote('Orientation', 'Bring ID card');
		await openStep('Paperwork');
		await writeNote('Paperwork', 'DD 93 pending');

		await fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
		await tick();

		expect(screen.queryByRole('button', { name: 'Close packet' })).toBeNull();
		await openStep('Orientation');
		expect(noteBox('Orientation')?.value).toBe('Bring ID card');
	});
});
