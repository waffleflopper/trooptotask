// @vitest-environment happy-dom
import { createClientAccess, type ClientAccessFacts } from '$lib/access/clientAccess';
import { createCapabilityMap } from '$lib/access/memberAccessShape';
import { SvelteURL } from 'svelte/reactivity';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import CalendarSettingsPage from './CalendarSettingsPage.svelte';
import { stubToolbarWidths } from '$lib/test-support/toolbarWidths';
import { toastStore } from '$lib/stores/toast.svelte';
import type { AssignmentType, SpecialDay, StatusType } from '$features/calendar/contracts';

const {
	statusTypesStoreMock,
	availabilityStoreMock,
	assignmentTypesStoreMock,
	specialDaysStoreMock,
	pageMock,
	gotoMock,
	navigated
} = vi.hoisted(() => ({
	gotoMock: vi.fn(),
	navigated: { callbacks: [] as (() => void)[] },
	pageMock: {
		url: new URL('http://localhost/org/org-1/calendar/settings') as URL,
		shallow: null as { url: URL } | null,
		state: {} as App.PageState,
		params: { orgId: 'org-1' }
	},
	statusTypesStoreMock: {
		items: [] as StatusType[],
		get active(): StatusType[] {
			return this.items.filter((type) => !type.archivedAt);
		},
		orgId: 'org-1',
		pendingOrder: null,
		orderBusy: false,
		add: vi.fn(),
		updateOrThrow: vi.fn(),
		remove: vi.fn(),
		setArchived: vi.fn(),
		loadUsage: vi.fn(),
		previewEffect: vi.fn(),
		setOrder: vi.fn()
	},
	availabilityStoreMock: {
		removeByStatusTypeLocal: vi.fn()
	},
	assignmentTypesStoreMock: {
		types: [] as AssignmentType[],
		pendingLaneIds: null,
		typesBusy: false,
		typeWritesBusy: false,
		addType: vi.fn(),
		updateType: vi.fn(),
		removeType: vi.fn(),
		setCalendarLanes: vi.fn()
	},
	specialDaysStoreMock: {
		items: [] as SpecialDay[],
		addClosureDays: vi.fn(),
		update: vi.fn(),
		remove: vi.fn(),
		resetFederalHolidays: vi.fn()
	}
}));

let accessFacts: ClientAccessFacts = { membershipRole: 'owner' };
const orgUrlSegment = 'org-1';
const access = createClientAccess(() => accessFacts);
const org = {
	get orgUrlSegment() {
		return orgUrlSegment;
	},
	get scopeSet() {
		return access.scopeSet;
	},
	affordanceForFeatureAction: access.affordanceForFeatureAction
};

vi.mock('$app/state', () => ({ page: pageMock }));
vi.mock('$app/navigation', () => ({
	goto: gotoMock,
	afterNavigate: (callback: () => void) => navigated.callbacks.push(callback)
}));

vi.mock('$features/calendar/stores/statusTypes.svelte', () => ({
	statusTypesStore: statusTypesStoreMock
}));

vi.mock('$features/calendar/stores/availability.svelte', () => ({
	availabilityStore: availabilityStoreMock
}));

vi.mock('$features/calendar/stores/specialDays.svelte', () => ({
	specialDaysStore: specialDaysStoreMock
}));

vi.mock('$features/calendar/stores/dailyAssignments.svelte', () => ({
	dailyAssignmentsStore: assignmentTypesStoreMock
}));

async function openRowAction(rowName: string, action: 'Edit' | 'Archive' | 'Delete' | 'Remove') {
	const trigger = screen.getByRole('button', {
		name: (name) => name === `More actions for ${rowName}` || name.startsWith(`More actions for ${rowName}, `)
	});
	await fireEvent.keyDown(trigger, { key: 'Enter' });
	await fireEvent.click(await screen.findByRole('menuitem', { name: action }));
}

describe('CalendarSettingsPage', () => {
	beforeEach(() => {
		cleanup();
		navigated.callbacks = [];
		pageMock.url = new SvelteURL('http://localhost/org/org-1/calendar/settings');
		pageMock.shallow = null;
		pageMock.state = {};
		gotoMock.mockReset();
		gotoMock.mockImplementation(async (href: string) => {
			pageMock.url.search = new URL(href, 'http://localhost').search;
		});
		accessFacts = { membershipRole: 'member', capabilityMap: createCapabilityMap('configure') };
		statusTypesStoreMock.items = [];
		statusTypesStoreMock.add.mockReset();
		statusTypesStoreMock.updateOrThrow.mockReset();
		statusTypesStoreMock.remove.mockReset();
		statusTypesStoreMock.setArchived.mockReset();
		statusTypesStoreMock.setArchived.mockResolvedValue(undefined);
		statusTypesStoreMock.loadUsage.mockReset();
		statusTypesStoreMock.loadUsage.mockResolvedValue({});
		statusTypesStoreMock.previewEffect.mockReset();
		statusTypesStoreMock.previewEffect.mockResolvedValue([]);
		statusTypesStoreMock.setOrder.mockReset();
		statusTypesStoreMock.setOrder.mockResolvedValue({ status: 'saved' });
		statusTypesStoreMock.add.mockResolvedValue({
			id: 'created-status',
			name: 'Created status',
			color: '#4a4a47',
			textColor: '#f8f7f4'
		});
		statusTypesStoreMock.updateOrThrow.mockResolvedValue(true);
		statusTypesStoreMock.remove.mockResolvedValue('deleted');
		availabilityStoreMock.removeByStatusTypeLocal.mockReset();
		assignmentTypesStoreMock.types = [];
		assignmentTypesStoreMock.addType.mockReset();
		assignmentTypesStoreMock.updateType.mockReset();
		assignmentTypesStoreMock.removeType.mockReset();
		assignmentTypesStoreMock.addType.mockResolvedValue({
			id: 'created-assignment',
			name: 'Created Assignment',
			shortName: 'CA',
			assignTo: 'personnel',
			color: '#2563eb',
			poolRules: null,
			weekendMode: 'same',
			excusals: [],
			showOnCalendar: false,
			sortOrder: 0
		});
		assignmentTypesStoreMock.updateType.mockResolvedValue(true);
		assignmentTypesStoreMock.removeType.mockResolvedValue('deleted');
		specialDaysStoreMock.items = [];
		specialDaysStoreMock.addClosureDays.mockReset();
		specialDaysStoreMock.update.mockReset();
		specialDaysStoreMock.remove.mockReset();
		specialDaysStoreMock.resetFederalHolidays.mockReset();
		specialDaysStoreMock.update.mockResolvedValue(true);
		specialDaysStoreMock.remove.mockResolvedValue('deleted');
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it('preserves the restricted settings state for non-managers', () => {
		accessFacts = { membershipRole: 'member', capabilityMap: createCapabilityMap('view') };

		render(CalendarSettingsPage, { props: { org, rankCatalog: Promise.resolve([]) } });

		expect(screen.getByText('Access restricted.')).toBeTruthy();
		expect(screen.getByRole('link', { name: 'View calendar' }).getAttribute('href')).toBe('/org/org-1/calendar');
		expect(screen.queryByRole('toolbar', { name: 'Calendar settings controls' })).toBeNull();
	});

	it('creates a status with no stored one-day label and closes the composer', async () => {
		render(CalendarSettingsPage, { props: { org, rankCatalog: Promise.resolve([]) } });
		await fireEvent.click(screen.getByRole('button', { name: 'Add new' }));
		const composer = screen.getByRole('form', { name: 'New status type' });
		await fireEvent.input(within(composer).getByLabelText('Name'), { target: { value: ' Quarters ' } });
		expect((within(composer).getByLabelText('One-day label') as HTMLInputElement).value).toBe('QUA');
		await fireEvent.click(within(composer).getByRole('button', { name: 'Add status type' }));
		expect(statusTypesStoreMock.add).toHaveBeenCalledWith({
			name: 'Quarters',
			color: '#4a5568',
			textColor: '#ffffff',
			rosterEffect: 'A',
			shortLabel: null
		});
		await waitFor(() => expect(screen.queryByRole('form', { name: 'New status type' })).toBeNull());
	});

	it('saves an edit only when it is valid and changed, and clears a stored label to the derived one', async () => {
		statusTypesStoreMock.items = [
			{
				id: 'leave',
				name: 'Leave',
				color: '#48bb78',
				textColor: '#ffffff',
				shortLabel: 'LV',
				rosterEffect: 'A',
				sortOrder: 0,
				archivedAt: null
			}
		];
		render(CalendarSettingsPage, { props: { org, rankCatalog: Promise.resolve([]) } });

		await openRowAction('Leave', 'Edit');
		const composer = screen.getByRole('form', { name: 'Edit Leave' });
		const label = within(composer).getByLabelText('One-day label') as HTMLInputElement;
		const save = within(composer).getByRole('button', { name: 'Save changes' }) as HTMLButtonElement;
		expect(save.disabled).toBe(true);

		await fireEvent.input(label, { target: { value: 'ABCD' } });
		expect(label.getAttribute('aria-invalid')).toBe('true');
		expect(save.disabled).toBe(true);
		await fireEvent.submit(composer);
		expect(statusTypesStoreMock.updateOrThrow).not.toHaveBeenCalled();

		await fireEvent.input(label, { target: { value: '' } });
		expect(save.disabled).toBe(false);
		await fireEvent.click(save);

		expect(statusTypesStoreMock.updateOrThrow).toHaveBeenCalledWith('leave', {
			name: 'Leave',
			color: '#48bb78',
			textColor: '#ffffff',
			rosterEffect: 'A',
			shortLabel: null
		});
	});

	it('creates a status with the roster effect chosen, with no preview', async () => {
		render(CalendarSettingsPage, { props: { org, rankCatalog: Promise.resolve([]) } });
		await fireEvent.click(screen.getByRole('button', { name: 'Add new' }));
		const composer = screen.getByRole('form', { name: 'New status type' });
		await fireEvent.input(within(composer).getByLabelText('Name'), { target: { value: 'Detail' } });
		await fireEvent.click(within(composer).getByRole('radio', { name: /Other duty/ }));
		await fireEvent.click(within(composer).getByRole('button', { name: 'Add status type' }));
		expect(statusTypesStoreMock.add).toHaveBeenCalledWith(expect.objectContaining({ rosterEffect: 'D' }));
		expect(statusTypesStoreMock.previewEffect).not.toHaveBeenCalled();
	});

	describe('changing the roster effect of a saved status', () => {
		const leave = {
			id: 'leave',
			name: 'Leave',
			color: '#48bb78',
			textColor: '#ffffff',
			shortLabel: 'LV',
			archivedAt: null,
			rosterEffect: 'A',
			sortOrder: 0
		} as const;
		const kim = {
			assignmentTypeId: 'cq',
			rosterName: 'CQ',
			track: 'all',
			personId: 'kim',
			person: 'SGT Kim',
			change: { kind: 'number', from: 11, to: 9 }
		} as const;

		async function chooseOtherDuty() {
			render(CalendarSettingsPage, { props: { org, rankCatalog: Promise.resolve([]) } });
			await openRowAction('Leave', 'Edit');
			const composer = screen.getByRole('form', { name: 'Edit Leave' });
			await fireEvent.click(within(composer).getByRole('radio', { name: /Other duty/ }));
			await fireEvent.click(within(composer).getByRole('button', { name: 'Save changes' }));
		}

		it('lists the changed numbers and saves nothing until confirmed', async () => {
			statusTypesStoreMock.items = [leave];
			statusTypesStoreMock.previewEffect.mockResolvedValueOnce([
				kim,
				{ ...kim, personId: 'lee', person: 'SPC Lee', change: { kind: 'earlier', days: 3 } }
			]);
			await chooseOtherDuty();

			const dialog = await screen.findByRole('alertdialog');
			expect(within(dialog).getByText('SGT Kim 11 → 9 on the CQ DA 6')).toBeTruthy();
			expect(within(dialog).getByText('SPC Lee: 3 earlier days change on the CQ DA 6')).toBeTruthy();
			expect(statusTypesStoreMock.previewEffect).toHaveBeenCalledWith('leave', 'D', expect.stringMatching(/^\d{4}-/));
			expect(statusTypesStoreMock.updateOrThrow).not.toHaveBeenCalled();

			await fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
			await waitFor(() =>
				expect(statusTypesStoreMock.updateOrThrow).toHaveBeenCalledWith(
					'leave',
					expect.objectContaining({ rosterEffect: 'D' })
				)
			);
		});
	});

	it('saves the full status order after a keyboard move and offers no grips while the list is filtered', async () => {
		const { layOut } = stubToolbarWidths();
		statusTypesStoreMock.items = [
			{
				id: 'leave',
				name: 'Leave',
				color: '#48bb78',
				textColor: '#ffffff',
				shortLabel: null,
				rosterEffect: 'A',
				sortOrder: 0,
				archivedAt: null
			},
			{
				id: 'school',
				name: 'School',
				color: '#4299e1',
				textColor: '#ffffff',
				shortLabel: 'SCH',
				rosterEffect: 'A',
				sortOrder: 1,
				archivedAt: null
			},
			{
				id: 'sick',
				name: 'Sick',
				color: '#e53e3e',
				textColor: '#ffffff',
				shortLabel: null,
				rosterEffect: 'A',
				sortOrder: 2,
				archivedAt: null
			}
		];
		render(CalendarSettingsPage, { props: { org, rankCatalog: Promise.resolve([]) } });
		await layOut(2000);

		await fireEvent.keyDown(screen.getByRole('button', { name: 'Reorder Leave' }), { key: 'ArrowDown' });
		expect(statusTypesStoreMock.setOrder).toHaveBeenCalledWith(['school', 'leave', 'sick']);

		const toolbar = screen.getByRole('toolbar', { name: 'Calendar settings controls' });
		await fireEvent.input(within(toolbar).getByRole('searchbox', { name: 'Filter Status Types' }), {
			target: { value: 's' }
		});
		await waitFor(() => expect(screen.queryByRole('button', { name: 'Reorder School' })).toBeNull());
		expect(screen.queryByRole('button', { name: /^Reorder / })).toBeNull();
		vi.unstubAllGlobals();
	});

	it('keeps the archive confirmation open and the calendar entries intact when archiving fails', async () => {
		statusTypesStoreMock.items = [
			{
				id: 'leave',
				name: 'Leave',
				color: '#48bb78',
				textColor: '#ffffff',
				shortLabel: null,
				rosterEffect: 'A',
				sortOrder: 3,
				archivedAt: null
			}
		];
		statusTypesStoreMock.setArchived.mockRejectedValueOnce(new Error('Could not archive'));
		const errorToast = vi.spyOn(toastStore, 'error').mockImplementation(() => 'toast-id');

		render(CalendarSettingsPage, { props: { org, rankCatalog: Promise.resolve([]) } });

		await openRowAction('Leave', 'Archive');
		const dialog = screen.getByRole('alertdialog', { name: 'Archive Status Type' });
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Archive' }));

		await waitFor(() => expect(errorToast).toHaveBeenCalledWith('Could not archive'));
		expect(screen.getByRole('alertdialog', { name: 'Archive Status Type' })).toBeTruthy();
		expect(statusTypesStoreMock.setArchived).toHaveBeenCalledWith('leave', true);
		expect(availabilityStoreMock.removeByStatusTypeLocal).not.toHaveBeenCalled();
	});

	it('keeps delete assignment confirmation open when deletion fails', async () => {
		assignmentTypesStoreMock.types = [
			{
				id: 'cq',
				name: 'Charge of Quarters',
				shortName: 'CQ',
				assignTo: 'personnel',
				color: '#2563eb',
				poolRules: null,
				weekendMode: 'same',
				excusals: [],
				showOnCalendar: false,
				sortOrder: 0
			}
		];
		assignmentTypesStoreMock.removeType.mockResolvedValueOnce('not-saved');

		render(CalendarSettingsPage, { props: { org, rankCatalog: Promise.resolve([]) } });

		await fireEvent.click(screen.getByRole('tab', { name: /Assignment Types/i }));
		await openRowAction('Charge of Quarters', 'Delete');
		const dialog = screen.getByRole('alertdialog', { name: 'Delete Assignment Type' });
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));

		await waitFor(() => expect(assignmentTypesStoreMock.removeType).toHaveBeenCalledWith('cq'));
		expect(screen.getByRole('alertdialog', { name: 'Delete Assignment Type' })).toBeTruthy();
		expect(screen.getByRole('button', { name: 'More actions for Charge of Quarters' })).toBeTruthy();
	});
});
