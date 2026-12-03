// @vitest-environment happy-dom
import type { ComponentProps } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import type { CalendarRangeData } from '$features/calendar/calendar.types';
import type { Personnel } from '$features/personnel/contracts';
import type { AvailabilityEntry, StatusType } from '$features/calendar/contracts';
import { toastStore } from '$lib/stores/toast.svelte';
import { StoreRequestError } from '$lib/stores/core';
import type { CalendarRangeOptions } from '$features/calendar/contexts/CalendarRangeCoordinator.svelte';
import CalendarRangeHost from '../test-support/CalendarRangeHost.svelte';
import BulkStatusAdd from './BulkStatusAdd.svelte';

vi.mock('$lib/components/ui/date-picker', async () => ({
	DatePicker: (await import('../test-support/DatePickerInputStub.svelte')).default
}));

function person(id: string, lastName: string): Personnel {
	return {
		id,
		rank: 'SPC',
		lastName,
		firstName: 'Pat',
		mos: '68W',
		clinicRole: '',
		groupId: 'alpha',
		groupName: 'Alpha'
	};
}

const able = person('person-able', 'Able');
const baker = person('person-baker', 'Baker');
const cole = person('person-cole', 'Cole');
const roster = [{ groupId: 'alpha', group: 'Alpha', personnel: [able, baker, cole] }];

const statusTypes: StatusType[] = [
	{
		id: 'leave',
		name: 'Leave',
		color: '#166534',
		textColor: '#ffffff',
		shortLabel: null,
		rosterEffect: 'A',
		sortOrder: 0,
		archivedAt: null
	},
	{
		id: 'training',
		name: 'Training',
		color: '#2563eb',
		textColor: '#ffffff',
		shortLabel: null,
		rosterEffect: 'A',
		sortOrder: 1,
		archivedAt: null
	}
];

const START = '2026-09-22';
const END = '2026-09-24';

// Baker already has Training on the first day; Cole is already on Leave for the last two.
const entries: AvailabilityEntry[] = [
	{ id: 'e1', personnelId: baker.id, statusTypeId: 'training', startDate: START, endDate: START, note: null },
	{ id: 'e2', personnelId: cole.id, statusTypeId: 'leave', startDate: '2026-09-23', endDate: '2026-09-30', note: null }
];

const savedFor = (...people: Personnel[]): AvailabilityEntry[] =>
	people.map((p) => ({
		id: `saved-${p.id}`,
		personnelId: p.id,
		statusTypeId: 'leave',
		startDate: START,
		endDate: END,
		note: null
	}));

function rangeData(range: { rangeStart: string; rangeEnd: string }): CalendarRangeData {
	return { ...range, availabilityEntries: [], specialDays: [], dailyAssignments: [] };
}

type Apply = ComponentProps<typeof BulkStatusAdd>['onApply'];

function renderAdd(
	options: {
		onApply?: Apply;
		onComplete?: () => void;
		loadRange?: CalendarRangeOptions['loadRange'];
		loaded?: boolean;
		prefill?: ComponentProps<typeof BulkStatusAdd>['prefill'];
		statusTypes?: StatusType[];
		undoAction?: ComponentProps<typeof BulkStatusAdd>['undoAction'];
	} = {}
) {
	const onApply = options.onApply ?? vi.fn<Apply>();
	const onComplete = options.onComplete ?? vi.fn<() => void>();
	// Unless `loaded` is false, the Calendar workspace already carries the dates the tests choose.
	const carried =
		options.loaded === false
			? { rangeStart: '2025-01-01', rangeEnd: '2025-01-31' }
			: { rangeStart: '2026-06-03', rangeEnd: '2026-10-31' };
	render(CalendarRangeHost<ComponentProps<typeof BulkStatusAdd>>, {
		props: {
			component: BulkStatusAdd,
			carried: {
				...carried,
				availabilityRange: { ...carried, ...(options.loaded !== false && { rangeStart: '2026-09-01' }) }
			},
			loadRange: options.loadRange ?? (async (_orgId, range) => rangeData(range)),
			props: {
				personnelByGroup: roster,
				statusTypes: options.statusTypes ?? statusTypes,
				availabilityEntries: entries,
				onApply,
				onComplete,
				undoAction: options.undoAction,
				prefill: options.prefill
			}
		}
	});
	return { onApply, onComplete };
}

async function setDates(start: string, end: string) {
	await fireEvent.input(screen.getByLabelText('Start date'), { target: { value: start } });
	await fireEvent.input(screen.getByLabelText('End date'), { target: { value: end } });
}

const addButton = () => screen.getByRole('button', { name: /^Add to \d+ (person|people)$/ }) as HTMLButtonElement;
const addCount = () => Number(addButton().textContent?.match(/\d+/)?.[0]);
const checkbox = (name: string) => screen.getByRole('checkbox', { name }) as HTMLButtonElement;
const chip = (name: string) => screen.getByRole('radio', { name });

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

it('locks the draft and roster while saving, then retries only the failed Person with the same criteria', async () => {
	vi.spyOn(toastStore, 'error').mockImplementation(() => 'error-toast');
	vi.spyOn(toastStore, 'success').mockImplementation(() => 'success-toast');
	let finishFirst!: (inserted: AvailabilityEntry[]) => void;
	const onApply = vi
		.fn<Apply>()
		.mockReturnValueOnce(new Promise((resolve) => (finishFirst = resolve)))
		.mockResolvedValueOnce(savedFor(baker));
	const { onComplete } = renderAdd({ onApply });
	await fireEvent.click(chip('Training'));
	await setDates('2026-10-05', '2026-10-07');
	await fireEvent.input(screen.getByLabelText('Note'), { target: { value: '  Retry without duplicates  ' } });
	await fireEvent.click(screen.getByRole('button', { name: 'Select available' }));
	await waitFor(() => expect(addButton().disabled).toBe(false));
	await fireEvent.click(addButton());

	const locked = [
		chip('Leave'),
		chip('Training'),
		screen.getByLabelText('Start date'),
		screen.getByLabelText('End date'),
		screen.getByLabelText('Note'),
		checkbox('Select SPC Able, Pat'),
		checkbox('Select SPC Baker, Pat'),
		checkbox('Select Alpha group')
	] as HTMLButtonElement[];
	expect(locked.map((control) => control.disabled)).toEqual(locked.map(() => true));

	finishFirst(savedFor(able, cole));
	await waitFor(() => expect(addCount()).toBe(1));
	expect(onComplete).not.toHaveBeenCalled();
	expect(checkbox('Select SPC Able, Pat').getAttribute('aria-checked')).toBe('false');
	expect(checkbox('Select SPC Baker, Pat').getAttribute('aria-checked')).toBe('true');
	expect(chip('Training').getAttribute('aria-checked')).toBe('true');
	expect((screen.getByLabelText('Start date') as HTMLInputElement).value).toBe('2026-10-05');
	expect((screen.getByLabelText('End date') as HTMLInputElement).value).toBe('2026-10-07');
	expect((screen.getByLabelText('Note') as HTMLInputElement).value).toBe('  Retry without duplicates  ');

	await fireEvent.click(addButton());

	await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
	expect(onApply.mock.calls).toEqual([
		[[able.id, baker.id, cole.id], 'training', '2026-10-05', '2026-10-07', 'Retry without duplicates'],
		[[baker.id], 'training', '2026-10-05', '2026-10-07', 'Retry without duplicates']
	]);
});

it('keeps the draft and selection and shows the server reason when the batch is refused', async () => {
	const errorToast = vi.spyOn(toastStore, 'error').mockImplementation(() => 'error-toast');
	const onApply = vi
		.fn()
		.mockRejectedValue(new StoreRequestError('End date must be on or after the start date', 400, true));
	const { onComplete } = renderAdd({ onApply });
	await setDates('2026-10-05', '2026-10-07');
	await fireEvent.click(checkbox('Select SPC Able, Pat'));
	await waitFor(() => expect(addButton().disabled).toBe(false));

	await fireEvent.click(addButton());

	await waitFor(() =>
		expect(errorToast).toHaveBeenCalledExactlyOnceWith('End date must be on or after the start date')
	);
	expect(addButton().disabled).toBe(false);
	expect(checkbox('Select SPC Able, Pat').getAttribute('aria-checked')).toBe('true');
	expect(onComplete).not.toHaveBeenCalled();
});

it.each(['Start date', 'End date'])('cannot add while %s is cleared', async (label) => {
	renderAdd();
	await fireEvent.click(checkbox('Select SPC Able, Pat'));

	await fireEvent.input(screen.getByLabelText(label), { target: { value: '' } });

	expect(screen.getByRole('alert')).toBeTruthy();
	expect(screen.queryByText(/Invalid Date/)).toBeNull();
	expect(addButton().disabled).toBe(true);
});

it('cannot add until the read of the chosen dates finishes', async () => {
	let finish!: (data: CalendarRangeData) => void;
	renderAdd({
		loaded: false,
		loadRange: (_orgId, range) =>
			new Promise((resolve) => {
				finish = () => resolve(rangeData(range));
			})
	});
	await setDates('2026-10-05', '2026-10-07');
	await fireEvent.click(checkbox('Select SPC Able, Pat'));

	expect(addButton().disabled).toBe(true);
	finish(rangeData({ rangeStart: '2026-10-05', rangeEnd: '2026-10-07' }));

	await waitFor(() => expect(addButton().disabled).toBe(false));
});

it('waits for the read of the new dates when the dates change while an earlier read is loading', async () => {
	const pending = new Map<string, () => void>();
	renderAdd({
		loaded: false,
		loadRange: (_orgId, range) =>
			new Promise((resolve) => {
				pending.set(range.rangeStart, () => resolve(rangeData(range)));
			})
	});
	await fireEvent.click(checkbox('Select SPC Able, Pat'));
	await setDates('2026-10-05', '2026-10-07');
	await waitFor(() => expect(pending.has('2026-10-05')).toBe(true));
	// Answer the read of the default dates so the next read is not queued behind it.
	for (const [start, answer] of pending) if (start !== '2026-10-05') answer();
	await setDates('2026-08-03', '2026-08-05');
	await waitFor(() => expect(pending.has('2026-08-03')).toBe(true));

	pending.get('2026-10-05')!();
	await new Promise((resolve) => setTimeout(resolve, 0));
	expect(addButton().disabled).toBe(true);

	pending.get('2026-08-03')!();
	await waitFor(() => expect(addButton().disabled).toBe(false));
});

it('offers Retry when the read fails and re-enables adding once it succeeds', async () => {
	const loadRange = vi
		.fn<(orgId: string, range: { rangeStart: string; rangeEnd: string }) => Promise<CalendarRangeData>>()
		.mockRejectedValueOnce(new Error('offline'))
		.mockImplementation(async (_orgId, range) => rangeData(range));
	renderAdd({ loaded: false, loadRange });
	await fireEvent.click(checkbox('Select SPC Able, Pat'));

	const retry = await screen.findByRole('button', { name: 'Retry' });
	expect(addButton().disabled).toBe(true);

	await fireEvent.click(retry);

	await waitFor(() => expect(addButton().disabled).toBe(false));
	expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
});

it('adds everyone not already on the status when Select available is used, including other-status overlaps', async () => {
	const onApply = vi.fn().mockResolvedValue(savedFor(able, baker));
	renderAdd({ onApply });
	await setDates(START, END);

	await fireEvent.click(screen.getByRole('button', { name: 'Select available' }));
	await waitFor(() => expect(addButton().disabled).toBe(false));
	await fireEvent.click(addButton());

	await waitFor(() => expect(onApply).toHaveBeenCalledTimes(1));
	expect(onApply.mock.calls[0].slice(0, 2)).toEqual([[able.id, baker.id], 'leave']);
});

it('adds a person who overlaps another status when picked by hand', async () => {
	const onApply = vi.fn().mockResolvedValue(savedFor(able, baker));
	renderAdd({ onApply });
	await setDates(START, END);

	await fireEvent.click(checkbox('Select SPC Able, Pat'));
	await fireEvent.click(checkbox('Select SPC Baker, Pat'));
	await waitFor(() => expect(addButton().disabled).toBe(false));
	await fireEvent.click(addButton());

	await waitFor(() => expect(onApply).toHaveBeenCalledTimes(1));
	expect(onApply.mock.calls[0].slice(0, 2)).toEqual([[able.id, baker.id], 'leave']);
});

it('drops a selected person from the batch when a status change makes them blocked, keeping the draft', async () => {
	const onApply = vi.fn().mockResolvedValue(savedFor(able));
	renderAdd({ onApply });
	await setDates(START, END);
	await fireEvent.click(chip('Training'));
	await fireEvent.input(screen.getByLabelText('Note'), { target: { value: 'Range week' } });
	await fireEvent.click(checkbox('Select SPC Able, Pat'));
	await fireEvent.click(checkbox('Select SPC Cole, Pat'));
	await waitFor(() => expect(addCount()).toBe(2));

	await fireEvent.click(chip('Leave'));
	await waitFor(() => expect(addCount()).toBe(1));
	await fireEvent.click(addButton());

	await waitFor(() => expect(onApply).toHaveBeenCalledTimes(1));
	expect(onApply).toHaveBeenCalledWith([able.id], 'leave', START, END, 'Range week');
});

it('shows the overlap warning only for the people who would be added', async () => {
	renderAdd();
	await setDates(START, END);
	await fireEvent.click(checkbox('Select SPC Baker, Pat'));
	const summary = screen.getByRole('region', { name: 'Bulk add summary' });
	expect(within(summary).getByText(/Training/).textContent).toMatch(/\b1\b/);

	await fireEvent.click(checkbox('Select SPC Baker, Pat'));

	expect(within(summary).queryByText(/Training/)).toBeNull();
});

it('opens with the Tasking’s people and dates, drops people off this roster, and saves them as ordinary entries', async () => {
	vi.spyOn(toastStore, 'success').mockImplementation(() => 'success-toast');
	const onApply = vi.fn<Apply>().mockResolvedValue(savedFor(able, baker));
	const { onComplete } = renderAdd({
		onApply,
		prefill: {
			taskingId: 'tasking-1',
			personnelIds: [able.id, baker.id, 'person-not-on-roster'],
			startDate: '2026-10-05',
			endDate: '2026-10-07'
		}
	});

	expect((screen.getByLabelText('Start date') as HTMLInputElement).value).toBe('2026-10-05');
	expect((screen.getByLabelText('End date') as HTMLInputElement).value).toBe('2026-10-07');
	expect(checkbox('Select SPC Able, Pat').getAttribute('aria-checked')).toBe('true');
	expect(checkbox('Select SPC Baker, Pat').getAttribute('aria-checked')).toBe('true');
	expect(checkbox('Select SPC Cole, Pat').getAttribute('aria-checked')).toBe('false');
	expect(screen.getByText(/changing who is picked later does not update them/)).toBeTruthy();

	await fireEvent.click(chip('Training'));
	await waitFor(() => expect(addButton().disabled).toBe(false));
	await fireEvent.click(addButton());

	await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
	expect(onApply).toHaveBeenCalledExactlyOnceWith([able.id, baker.id], 'training', '2026-10-05', '2026-10-07', null);
});

it('says nothing about a Tasking when none asked', () => {
	renderAdd();

	expect(screen.queryByText(/changing who is picked later/)).toBeNull();
	expect(checkbox('Select SPC Able, Pat').getAttribute('aria-checked')).toBe('false');
});

it('offers only active statuses and starts on the first of them', async () => {
	const onApply = vi.fn<Apply>().mockResolvedValue(savedFor(able));
	renderAdd({ onApply, statusTypes: [{ ...statusTypes[0], archivedAt: '2030-01-02T03:04:05Z' }, statusTypes[1]] });
	await setDates(START, END);

	expect(screen.queryByRole('radio', { name: 'Leave' })).toBeNull();
	expect(chip('Training').getAttribute('aria-checked')).toBe('true');
	await fireEvent.click(checkbox('Select SPC Able, Pat'));
	await waitFor(() => expect(addButton().disabled).toBe(false));
	await fireEvent.click(addButton());

	await waitFor(() => expect(onApply).toHaveBeenCalledTimes(1));
	expect(onApply.mock.calls[0].slice(0, 2)).toEqual([[able.id], 'training']);
});

it('has no status to add when every status is archived', () => {
	renderAdd({ statusTypes: statusTypes.map((type) => ({ ...type, archivedAt: '2030-01-02T03:04:05Z' })) });

	expect(screen.queryAllByRole('radio')).toEqual([]);
});

it('offers Undo for exactly the entries the add saved, held for ten seconds', async () => {
	const success = vi.spyOn(toastStore, 'success').mockImplementation(() => 'success-toast');
	const undo = { label: 'Undo', onClick: vi.fn() };
	const undoAction = vi.fn(() => undo);
	const saved = savedFor(able, baker);
	const { onComplete } = renderAdd({ onApply: vi.fn<Apply>().mockResolvedValue(saved), undoAction });
	await setDates(START, END);
	await fireEvent.click(screen.getByRole('button', { name: 'Select available' }));
	await waitFor(() => expect(addButton().disabled).toBe(false));

	await fireEvent.click(addButton());

	await waitFor(() => expect(onComplete).toHaveBeenCalledTimes(1));
	expect(undoAction).toHaveBeenCalledExactlyOnceWith({ remove: saved });
	expect(success.mock.calls[0].slice(1)).toEqual([10000, undo]);
});

it('offers no Undo when only some of the people were saved', async () => {
	vi.spyOn(toastStore, 'error').mockImplementation(() => 'error-toast');
	const success = vi.spyOn(toastStore, 'success').mockImplementation(() => 'success-toast');
	const undoAction = vi.fn(() => ({ label: 'Undo', onClick: vi.fn() }));
	renderAdd({ onApply: vi.fn<Apply>().mockResolvedValue(savedFor(able)), undoAction });
	await setDates(START, END);
	await fireEvent.click(screen.getByRole('button', { name: 'Select available' }));
	await waitFor(() => expect(addButton().disabled).toBe(false));

	await fireEvent.click(addButton());

	await waitFor(() => expect(addCount()).toBe(1));
	expect(undoAction).not.toHaveBeenCalled();
	expect(success).not.toHaveBeenCalled();
});
