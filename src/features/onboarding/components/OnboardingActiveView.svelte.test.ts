// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClientAccess } from '$lib/access/clientAccess';
import { createCapabilityMap } from '$lib/access/memberAccessShape';
import { OnboardingPageContext } from '../contexts/OnboardingPageContext.svelte';
import type { OnboardingStepProgress, PersonnelOnboarding } from '../onboarding.types';
import { onboardingStore } from '../stores/onboarding.svelte';
import OnboardingActiveView from './OnboardingActiveView.svelte';
import StartOnboardingModal from './StartOnboardingModal.svelte';
import { pressEscape } from '$lib/test-support/dialogDismissal';

const navigation = vi.hoisted(() => vi.fn());
vi.mock('$app/navigation', () => ({
	beforeNavigate: navigation,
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

describe('onboarding packet step notes', () => {
	it("keeps a typed note when another step's note is opened, and still blocks Close packet", async () => {
		renderPacket();
		await openPacket();
		await writeNote('Orientation', 'Bring ID card');

		await openStep('Paperwork');
		await fireEvent.click(screen.getByRole('button', { name: 'Add note' }));
		expect(noteBox('Paperwork')?.value).toBe('');
		await openStep('Orientation');

		expect(noteBox('Orientation')?.value).toBe('Bring ID card');
		const cancel = vi.fn();
		navigation.mock.lastCall![0]({ cancel, willUnload: true, to: null });
		expect(cancel).toHaveBeenCalledOnce();
		expect(screen.queryByRole('button', { name: 'Close packet' })).toBeNull();
	});

	it("cancelling one step's note leaves the other step's draft and its Close packet guard", async () => {
		renderPacket();
		await openPacket();
		await writeNote('Orientation', 'Bring ID card');
		await openStep('Paperwork');
		await fireEvent.click(screen.getByRole('button', { name: 'Add note' }));

		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(noteBox('Paperwork')).toBeNull();
		expect(screen.queryByRole('button', { name: 'Close packet' })).toBeNull();

		await openStep('Orientation');
		expect(noteBox('Orientation')?.value).toBe('Bring ID card');
	});

	it("saving one step's note clears only that step", async () => {
		const { addNote } = renderPacket();
		await openPacket();
		await openPacket();
		await writeNote('Orientation', 'Bring ID card');
		await openStep('Paperwork');
		await writeNote('Paperwork', 'DD 93 pending');

		await fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
		await tick();
		expect(noteBox('Paperwork')).toBeNull();
		expect(addNote).toHaveBeenCalledWith(expect.objectContaining({ id: 's-paperwork' }), 'DD 93 pending');

		await openStep('Orientation');
		expect(noteBox('Orientation')?.value).toBe('Bring ID card');
	});

	it('a blank note does not block Close packet', async () => {
		renderPacket();
		await openPacket();
		await fireEvent.click(screen.getByRole('button', { name: 'Add note' }));

		expect(noteBox('Orientation')).not.toBeNull();
		expect(screen.getByRole('button', { name: 'Close packet' })).toBeTruthy();
	});
});

// StartOnboardingModal's cases live here because the browser-environment file budget is full.
describe('Start Onboarding dialog, leaving it', () => {
	const open = () => {
		const onClose = vi.fn();
		const member = { id: 'p-1', rank: 'SPC', firstName: 'Ana', lastName: 'Able', mos: '', clinicRole: '' };
		render(StartOnboardingModal, {
			props: {
				personnel: [{ ...member, groupId: null, groupName: '' }],
				canAddPerson: false,
				existingOnboardingPersonnelIds: [],
				groups: [],
				rankCatalog: [],
				rankCatalogUnavailable: false,
				templates: [],
				onSubmit: vi.fn(),
				onAddPerson: vi.fn(),
				onClose
			}
		});
		return onClose;
	};

	it('closes on Escape while untouched', async () => {
		const onClose = open();

		await pressEscape();

		expect(onClose).toHaveBeenCalledOnce();
	});

	it('keeps the chosen members through Escape', async () => {
		const onClose = open();
		await fireEvent.focus(screen.getByRole('combobox', { name: 'Members' }));
		await tick();
		await fireEvent.click(screen.getByRole('option', { name: /SPC Able/ }));
		await tick();

		await pressEscape();

		expect(onClose).not.toHaveBeenCalled();
		expect(screen.getByRole('button', { name: 'Start onboarding for 1 person' })).toBeTruthy();
	});
});
