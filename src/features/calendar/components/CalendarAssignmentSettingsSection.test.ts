// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import CalendarAssignmentSettingsSection from './CalendarAssignmentSettingsSection.svelte';
import type { AssignmentType } from '$features/calendar/contracts';
import { BUILT_IN_RANK_CATALOG, type Personnel } from '$features/personnel/contracts';

const { store, roster } = vi.hoisted(() => ({
	store: {
		types: [] as AssignmentType[],
		pendingLaneIds: null as string[] | null,
		typesBusy: false,
		typeWritesBusy: false,
		addType: vi.fn(),
		updateType: vi.fn(),
		removeType: vi.fn(),
		setCalendarLanes: vi.fn(),
		saveRosterSettings: vi.fn()
	},
	roster: { items: [] as Personnel[] }
}));

vi.mock('$features/calendar/stores/dailyAssignments.svelte', () => ({ dailyAssignmentsStore: store }));
vi.mock('$features/personnel', () => ({ rosterStore: roster, groupsStore: { items: [] } }));
vi.mock('./StartingNumbersRow.svelte', async () => ({
	default: (await import('$lib/test-stubs/VisibleStub.svelte')).default
}));

function type(id: string, name: string, overrides: Partial<AssignmentType> = {}): AssignmentType {
	return {
		id,
		name,
		shortName: name.slice(0, 2).toUpperCase(),
		assignTo: 'personnel',
		color: '#b91c1c',
		poolRules: null,
		weekendMode: 'same',
		excusals: [],
		showOnCalendar: false,
		sortOrder: 0,
		...overrides
	};
}

function person(id: string, rank: string, lastName: string, firstName: string): Personnel {
	return { id, rank, lastName, firstName, mos: '', clinicRole: '', groupId: null, groupName: '' };
}

const lane = (id: string, name: string, sortOrder: number) => type(id, name, { showOnCalendar: true, sortOrder });

function renderSection(searchQuery = '') {
	return render(CalendarAssignmentSettingsSection, {
		props: { canMutate: true, searchQuery, rankCatalog: Promise.resolve(BUILT_IN_RANK_CATALOG) }
	});
}

async function openRowMenu(typeName: string, action: 'Edit' | 'Delete') {
	await fireEvent.keyDown(screen.getByRole('button', { name: `More actions for ${typeName}` }), { key: 'Enter' });
	await fireEvent.click(await screen.findByRole('menuitem', { name: action }));
}

beforeEach(() => {
	store.types = [
		lane('cq', 'Charge of Quarters', 1),
		type('runner', 'Runner'),
		lane('sd', 'Staff Duty', 0),
		type('gate', 'Gate Guard'),
		type('old', 'Old Duty', { archivedAt: '2026-01-01T00:00:00.000Z' })
	];
	store.pendingLaneIds = null;
	store.typesBusy = false;
	store.typeWritesBusy = false;
	store.addType.mockReset();
	store.updateType.mockReset().mockResolvedValue(true);
	store.removeType.mockReset().mockResolvedValue('deleted');
	store.setCalendarLanes.mockReset().mockResolvedValue({ status: 'saved' });
	store.saveRosterSettings.mockReset().mockImplementation(async (id: string) => store.types.find((t) => t.id === id));
	roster.items = [person('p-pike', 'SGT', 'Pike', 'Dana'), person('p-kim', 'SPC', 'Kim', 'Jae-won')];
});

afterEach(() => {
	cleanup();
	document.body.innerHTML = '';
});

describe('CalendarAssignmentSettingsSection', () => {
	it('appends a type when switched on and removes only that type when switched off', async () => {
		renderSection();
		await fireEvent.click(screen.getByRole('switch', { name: 'Show Gate Guard on the calendar' }));
		expect(store.setCalendarLanes).toHaveBeenLastCalledWith(['sd', 'cq', 'gate']);
		cleanup();

		store.types = [lane('sd', 'Staff Duty', 0), lane('cq', 'Charge of Quarters', 1), lane('gate', 'Gate Guard', 2)];
		renderSection();
		await fireEvent.click(screen.getByRole('switch', { name: 'Show Staff Duty on the calendar' }));
		expect(store.setCalendarLanes).toHaveBeenLastCalledWith(['cq', 'gate']);
	});

	it('moves a lane with the keyboard and announces its new position', async () => {
		renderSection();

		await fireEvent.keyDown(screen.getByRole('button', { name: 'Reorder Staff Duty' }), { key: 'ArrowDown' });

		expect(store.setCalendarLanes).toHaveBeenCalledWith(['cq', 'sd']);
		await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/Staff Duty.*2 of 2/));
	});

	it('keeps an excusal out until it has a reason, and saves it without starting a new form', async () => {
		renderSection();
		await openRowMenu('Runner', 'Edit');
		const dialog = await screen.findByRole('dialog', { name: 'Edit Assignment Type' });

		await fireEvent.click(within(dialog).getByRole('button', { name: 'Excuse someone' }));
		const excuse = await screen.findByRole('dialog', { name: 'Excuse someone' });
		await fireEvent.click(within(excuse).getByRole('button', { name: 'Person to excuse' }));
		await fireEvent.click(await screen.findByRole('option', { name: 'SGT Pike, Dana' }));
		await fireEvent.click(within(excuse).getByRole('button', { name: 'Excuse' }));
		expect(within(excuse).getByLabelText('Reason').getAttribute('aria-invalid')).toBe('true');
		expect(within(dialog).queryByRole('button', { name: 'Reinstate SGT Pike' })).toBeNull();

		await fireEvent.input(within(excuse).getByLabelText('Reason'), { target: { value: '  First sergeant ' } });
		await fireEvent.click(within(excuse).getByRole('button', { name: 'Excuse' }));
		expect(within(dialog).getByRole('button', { name: 'Reinstate SGT Pike' })).toBeTruthy();
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));

		await waitFor(() =>
			expect(store.saveRosterSettings).toHaveBeenCalledWith(
				'runner',
				expect.objectContaining({ poolRules: null, excusals: [{ personId: 'p-pike', reason: 'First sergeant' }] })
			)
		);
		expect(screen.queryByRole('alertdialog')).toBeNull();
	});

	it('counts the people a rank range matches, minus anyone excused', async () => {
		roster.items = [
			person('p-pike', 'SGT', 'Pike', 'Dana'),
			person('p-kim', 'SPC', 'Kim', 'Jae-won'),
			person('p-ruiz', 'PFC', 'Ruiz', 'Ana'),
			person('p-ward', 'SSG', 'Ward', 'Lee')
		];
		store.types = [
			type('runner', 'Runner', { excusals: [{ personId: 'p-kim', reason: 'Profile', startsOn: '2026-01-01' }] })
		];
		renderSection();
		await openRowMenu('Runner', 'Edit');
		const dialog = await screen.findByRole('dialog', { name: 'Edit Assignment Type' });

		await fireEvent.click(await within(dialog).findByRole('radio', { name: 'Only people who match' }));
		await fireEvent.change(within(dialog).getByRole('combobox', { name: 'From rank' }), { target: { value: 'SGT' } });
		await fireEvent.change(within(dialog).getByRole('combobox', { name: 'Through rank' }), {
			target: { value: 'PFC' }
		});

		expect(within(dialog).getByRole('status').textContent).toMatch(/^\s*2\s+people on this roster/);
	});

	describe('a rule change on a saved roster', () => {
		beforeEach(() => {
			vi.useFakeTimers({ toFake: ['Date'] });
			vi.setSystemTime(new Date(2026, 9, 17, 12));
		});
		afterEach(() => vi.useRealTimers());

		it('asks before starting a new DA 6 the day after Save is pressed, and saves only once confirmed', async () => {
			renderSection();
			await openRowMenu('Runner', 'Edit');
			const dialog = await screen.findByRole('dialog', { name: 'Edit Assignment Type' });

			await fireEvent.click(within(dialog).getByRole('radio', { name: 'Separate count' }));
			vi.setSystemTime(new Date(2026, 9, 18, 0, 5));
			await fireEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
			const confirm = await screen.findByRole('alertdialog', { name: 'Start a new DA 6?' });
			expect(confirm.textContent).toContain('19 Oct');
			expect(store.saveRosterSettings).not.toHaveBeenCalled();

			await fireEvent.click(within(confirm).getByRole('button', { name: 'Save changes' }));
			await waitFor(() =>
				expect(store.saveRosterSettings).toHaveBeenCalledWith(
					'runner',
					expect.objectContaining({ weekendMode: 'separate', today: '2026-10-18' })
				)
			);
		});
	});
});
