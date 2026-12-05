// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Personnel } from '$features/personnel/contracts';
import type { PersonnelOnboarding } from '../onboarding.types';
import type { OnboardingTemplate } from '../onboarding.types';
import type { StartOnboardingOutcome } from '../contracts';
import StartOnboardingModal from './StartOnboardingModal.svelte';

const person = (id: string, lastName: string, firstName: string) =>
	({
		id,
		rank: 'SGT',
		lastName,
		firstName,
		mos: '68W',
		clinicRole: 'Medic',
		groupId: null,
		groupName: ''
	}) as Personnel;
const personnel = [
	person('person-1', 'Smith', 'Jane'),
	person('person-2', 'Jones', 'Al'),
	person('person-3', 'Young', 'Bo')
];

const template = (id: string, name: string, isDefault = false): OnboardingTemplate => ({
	id,
	orgId: 'org-1',
	name,
	description: null,
	createdAt: '2026-03-01',
	isDefault
});
const standard = template('template-1', 'Standard Inprocessing');

const packet = (personnelId: string): PersonnelOnboarding => ({
	id: `packet-${personnelId}`,
	personnelId,
	templateId: 'template-1',
	status: 'in_progress',
	startedAt: '2026-03-15',
	completedAt: null,
	cancelledAt: null,
	steps: []
});
const started = (personnelId: string): StartOnboardingOutcome => ({
	personnelId,
	outcome: 'started',
	onboarding: packet(personnelId)
});

function renderModal(overrides: Record<string, unknown> = {}) {
	const props = {
		personnel,
		canAddPerson: false,
		existingOnboardingPersonnelIds: [] as string[],
		groups: [],
		rankCatalogUnavailable: false,
		rankCatalog: [],
		templates: [standard],
		onSubmit: vi.fn(),
		onAddPerson: vi.fn(),
		onClose: vi.fn(),
		...overrides
	};
	return { ...render(StartOnboardingModal, { props }), props };
}

async function choose(...names: string[]) {
	await fireEvent.focus(screen.getByRole('combobox', { name: 'Members' }));
	for (const name of names) {
		const listbox = await screen.findByRole('listbox');
		await fireEvent.click(within(listbox).getByRole('option', { name: new RegExp(name) }));
	}
	await fireEvent.keyDown(screen.getByRole('combobox', { name: 'Members' }), { key: 'Escape' });
}
const startButton = (name: string | RegExp = /Start onboarding/i) => screen.getByRole('button', { name });

afterEach(async () => {
	cleanup();
	await new Promise((resolve) => setTimeout(resolve, 30));
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe('StartOnboardingModal', () => {
	it('offers existing members without an Add Person action when Personnel create is denied', () => {
		renderModal();

		expect(screen.getByRole('combobox', { name: 'Members' })).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Add Person' })).toBeNull();
	});

	it('submits the chosen members, start date and template, and closes only after the save is confirmed', async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		vi.setSystemTime(new Date('2026-03-15T12:00:00.000Z'));
		let confirm!: (outcomes: StartOnboardingOutcome[]) => void;
		const onSubmit = vi.fn(() => new Promise<StartOnboardingOutcome[]>((resolve) => (confirm = resolve)));
		const { props } = renderModal({ onSubmit });

		await choose('Smith', 'Young');
		await fireEvent.click(startButton());

		expect(props.onClose).not.toHaveBeenCalled();
		expect((startButton() as HTMLButtonElement).disabled).toBe(true);
		await fireEvent.click(startButton());
		expect(onSubmit).toHaveBeenCalledTimes(1);
		expect(onSubmit).toHaveBeenCalledWith(['person-1', 'person-3'], '2026-03-15', 'template-1');
		confirm([started('person-1'), started('person-3')]);

		await waitFor(() => expect(props.onClose).toHaveBeenCalledTimes(1));
	});
});
