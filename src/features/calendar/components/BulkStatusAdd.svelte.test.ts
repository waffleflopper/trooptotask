// @vitest-environment happy-dom
import { tick, type ComponentProps } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { goto } from '$app/navigation';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import type { CalendarRangeData } from '$features/calendar/calendar.types';
import type { Personnel } from '$features/personnel/contracts';
import type { AvailabilityEntry, StatusType } from '$features/calendar/contracts';
import { toastStore } from '$lib/stores/toast.svelte';
import type { CalendarRangeOptions } from '$features/calendar/contexts/CalendarRangeCoordinator.svelte';
import CalendarRangeHost from '../test-support/CalendarRangeHost.svelte';
import BulkStatusAdd from './BulkStatusAdd.svelte';

const departures = vi.hoisted(() => ({ guards: [] as Array<(navigation: object) => void> }));
vi.mock('$app/navigation', () => ({
	beforeNavigate: (guard: (navigation: object) => void) => departures.guards.push(guard),
	goto: vi.fn()
}));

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
	const carried =
		options.loaded === false
			? { rangeStart: '2025-01-01', rangeEnd: '2025-01-31' }
			: { rangeStart: '2026-06-03', rangeEnd: '2026-10-31' };
	let catalog = $state.raw(options.statusTypes ?? statusTypes);
	const props = {
		personnelByGroup: roster,
		get statusTypes() {
			return catalog;
		},
		availabilityEntries: entries,
		onApply,
		onComplete,
		undoAction: options.undoAction,
		prefill: options.prefill
	};
	render(CalendarRangeHost<ComponentProps<typeof BulkStatusAdd>>, {
		props: {
			component: BulkStatusAdd,
			carried: {
				...carried,
				availabilityRange: { ...carried, ...(options.loaded !== false && { rangeStart: '2026-09-01' }) }
			},
			loadRange: options.loadRange ?? (async (_orgId, range) => rangeData(range)),
			props
		}
	});
	const refreshStatuses = async (next: StatusType[]) => {
		catalog = next;
		await tick();
	};
	return { onApply, onComplete, refreshStatuses };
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
	departures.guards.length = 0;
});

const dialog = () => screen.queryByRole('alertdialog', { name: 'Discard your picks?' });
const SAVING = 'Your changes are still saving. Try again when the save finishes.';

/** Presses a link out of the page and reports whether the page held the user back to ask. */
async function tryToLeave() {
	const cancel = vi.fn();
	const to = { url: new URL('https://app.test/org/bravo/personnel') };
	for (const guard of departures.guards) guard({ type: 'link', to, cancel });
	await Promise.resolve();
	await tick();
	return { held: cancel.mock.calls.length > 0 && dialog() !== null };
}
const keepEditing = () => fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
const discardAndLeave = () => fireEvent.click(screen.getByRole('button', { name: 'Discard and leave' }));
const readyToAdd = () => vi.waitUntil(() => !addButton().disabled);
const picked = (name: string) => checkbox(name).getAttribute('aria-checked') === 'true';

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

it('lets an untouched form leave, and asks about picked people, a note, other dates or another status', async () => {
	renderAdd();
	expect(await tryToLeave()).toEqual({ held: false });

	await fireEvent.click(checkbox('Select SPC Able, Pat'));
	expect(await tryToLeave()).toEqual({ held: true });
	await keepEditing();
	await fireEvent.click(checkbox('Select SPC Able, Pat'));
	expect(await tryToLeave()).toEqual({ held: false });

	await fireEvent.input(screen.getByLabelText('Note'), { target: { value: 'JRTC rotation' } });
	expect((await tryToLeave()).held).toBe(true);
	await keepEditing();
	await fireEvent.input(screen.getByLabelText('Note'), { target: { value: '' } });

	await setDates(START, END);
	expect((await tryToLeave()).held).toBe(true);
});

it('does not count a status chip that matches the status already shown as a change', async () => {
	renderAdd();
	await fireEvent.click(chip('Leave'));
	expect(await tryToLeave()).toEqual({ held: false });

	await fireEvent.click(chip('Training'));
	expect((await tryToLeave()).held).toBe(true);
	await keepEditing();
	await fireEvent.click(chip('Leave'));
	expect(await tryToLeave()).toEqual({ held: false });
});

it('keeps the status shown, and what counts as a change, when a colleague reorders the statuses', async () => {
	const { refreshStatuses } = renderAdd();
	await refreshStatuses(statusTypes.toReversed());
	expect(chip('Leave').getAttribute('aria-checked')).toBe('true');
	expect(await tryToLeave()).toEqual({ held: false });

	await refreshStatuses(statusTypes);
	await fireEvent.click(chip('Training'));
	await refreshStatuses(statusTypes.toReversed());
	expect((await tryToLeave()).held).toBe(true);
});

it('lets the user leave after a full save even when a colleague then reorders the statuses', async () => {
	vi.spyOn(toastStore, 'success').mockImplementation(() => 'success-toast');
	const { refreshStatuses } = renderAdd({ onApply: vi.fn<Apply>().mockResolvedValue(savedFor(able)) });
	await setDates(START, END);
	await fireEvent.click(chip('Training'));
	await fireEvent.click(checkbox('Select SPC Able, Pat'));
	await readyToAdd();
	await fireEvent.click(addButton());
	await vi.waitUntil(() => addCount() === 0);

	await refreshStatuses(statusTypes.toReversed());
	expect(await tryToLeave()).toEqual({ held: false });
});

it('keeps every pick, the note, the status and the dates on Keep editing, and goes on to the target on Discard', async () => {
	renderAdd();
	await fireEvent.click(chip('Training'));
	await setDates(START, END);
	await fireEvent.input(screen.getByLabelText('Note'), { target: { value: 'JRTC rotation' } });
	await fireEvent.click(checkbox('Select SPC Able, Pat'));
	await fireEvent.click(checkbox('Select SPC Cole, Pat'));

	expect((await tryToLeave()).held).toBe(true);
	await keepEditing();
	expect(dialog()).toBeNull();
	expect(goto).not.toHaveBeenCalled();
	expect(picked('Select SPC Able, Pat') && picked('Select SPC Cole, Pat') && !picked('Select SPC Baker, Pat')).toBe(
		true
	);
	expect((screen.getByLabelText('Note') as HTMLInputElement).value).toBe('JRTC rotation');
	expect(chip('Training').getAttribute('aria-checked')).toBe('true');
	expect((screen.getByLabelText('Start date') as HTMLInputElement).value).toBe(START);
	expect((screen.getByLabelText('End date') as HTMLInputElement).value).toBe(END);

	expect((await tryToLeave()).held).toBe(true);
	await discardAndLeave();
	expect(dialog()).toBeNull();
	expect(goto).toHaveBeenCalledExactlyOnceWith(new URL('https://app.test/org/bravo/personnel'), { replace: false });
});

it('lets a form that opened filled in from a tasking leave until the user changes it', async () => {
	renderAdd({ prefill: { taskingId: 'tasking-1', personnelIds: [able.id], startDate: START, endDate: END } });
	expect(await tryToLeave()).toEqual({ held: false });

	await fireEvent.click(checkbox('Select SPC Baker, Pat'));
	expect((await tryToLeave()).held).toBe(true);
});

it('says the save is still running while it runs, then lets the user leave after a full save', async () => {
	const info = vi.spyOn(toastStore, 'info').mockImplementation(() => 'info-toast');
	vi.spyOn(toastStore, 'success').mockImplementation(() => 'success-toast');
	let finish!: (inserted: AvailabilityEntry[]) => void;
	const onApply = vi.fn<Apply>().mockReturnValue(new Promise((resolve) => (finish = resolve)));
	let leavingAtCompletion!: Promise<{ held: boolean }>;
	const completed = new Promise<void>((resolve) => {
		renderAdd({
			onApply,
			onComplete: () => {
				leavingAtCompletion = tryToLeave();
				resolve();
			}
		});
	});
	await setDates(START, END);
	await fireEvent.input(screen.getByLabelText('Note'), { target: { value: 'Block leave' } });
	await fireEvent.click(screen.getByRole('button', { name: 'Select available' }));
	await readyToAdd();
	await fireEvent.click(addButton());

	expect((await tryToLeave()).held).toBe(false);
	expect(info).toHaveBeenLastCalledWith(SAVING);

	finish(savedFor(able, baker));
	await completed;
	expect(await leavingAtCompletion).toEqual({ held: false });
	expect(await tryToLeave()).toEqual({ held: false });
});

it('asks about the people a save left selected for a retry, and lets the user leave once they are saved', async () => {
	vi.spyOn(toastStore, 'error').mockImplementation(() => 'error-toast');
	vi.spyOn(toastStore, 'success').mockImplementation(() => 'success-toast');
	const onApply = vi
		.fn<Apply>()
		.mockResolvedValueOnce([])
		.mockResolvedValueOnce(savedFor(able))
		.mockResolvedValueOnce(savedFor(baker));
	renderAdd({ onApply });
	await setDates(START, END);
	await fireEvent.click(screen.getByRole('button', { name: 'Select available' }));
	await readyToAdd();

	await fireEvent.click(addButton());
	await readyToAdd();
	expect((await tryToLeave()).held).toBe(true);
	await keepEditing();

	await fireEvent.click(addButton());
	await readyToAdd();
	expect(addCount()).toBe(1);
	expect(picked('Select SPC Baker, Pat')).toBe(true);
	expect((await tryToLeave()).held).toBe(true);
	await keepEditing();
	expect(picked('Select SPC Baker, Pat')).toBe(true);

	await fireEvent.click(addButton());
	await vi.waitUntil(() => addCount() === 0);
	expect(await tryToLeave()).toEqual({ held: false });
});
