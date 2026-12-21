// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick, type ComponentProps } from 'svelte';
import { goto } from '$app/navigation';
import { formatDate } from '$lib/utils/dates';
import type { Personnel } from '$features/personnel/contracts';
import type { AvailabilityEntry, StatusType } from '$features/calendar/contracts';
import type { CalendarRangeData } from '$features/calendar/calendar.types';
import type { CalendarRangeOptions } from '$features/calendar/contexts/CalendarRangeCoordinator.svelte';
import { availabilityStore } from '$features/calendar/stores/availability.svelte';
import type { CalendarRangeRequest } from '$features/calendar/utils/calendarRange';
import { toastStore } from '$lib/stores/toast.svelte';
import CalendarRangeHost from '../test-support/CalendarRangeHost.svelte';
import BulkStatusRemove from './BulkStatusRemove.svelte';

const departures = vi.hoisted(() => ({ guards: [] as Array<(navigation: object) => void> }));
vi.mock('$app/navigation', () => ({
	beforeNavigate: (guard: (navigation: object) => void) => departures.guards.push(guard),
	goto: vi.fn()
}));

vi.mock('$lib/components/ui/date-picker', async () => ({
	DatePicker: (await import('../test-support/DatePickerInputStub.svelte')).default
}));

const person: Personnel = {
	id: 'p1',
	rank: 'SGT',
	lastName: 'Able',
	firstName: 'Ann',
	mos: '11B',
	clinicRole: '',
	groupId: 'group-1',
	groupName: 'Alpha'
};

const leave: StatusType = {
	id: 'leave',
	name: 'Leave',
	color: '#48bb78',
	textColor: '#ffffff',
	shortLabel: null,
	rosterEffect: 'A',
	sortOrder: 0,
	archivedAt: null
};

function availabilityEntry(overrides: Partial<AvailabilityEntry> = {}): AvailabilityEntry {
	const today = formatDate(new Date());
	return {
		id: 'availability-1',
		personnelId: person.id,
		statusTypeId: leave.id,
		startDate: today,
		endDate: today,
		note: null,
		...overrides
	};
}

type Props = ComponentProps<typeof BulkStatusRemove>;
type LoadRange = NonNullable<CalendarRangeOptions['loadRange']>;

const replyWith =
	(entries: AvailabilityEntry[]) =>
	(read: CalendarRangeRequest): CalendarRangeData => ({
		rangeStart: read.rangeStart,
		rangeEnd: read.rangeEnd,
		availabilityEntries: entries
	});

function renderRemove({
	entries = [],
	loadRange = async (_orgId, read) => replyWith(entries)(read),
	catalog = () => [leave],
	...props
}: Partial<Omit<Props, 'statusTypes'>> & {
	entries?: AvailabilityEntry[];
	loadRange?: LoadRange;
	catalog?: () => StatusType[];
} = {}) {
	const carried = { rangeStart: '2000-01-01', rangeEnd: '2000-01-31' };
	return render(CalendarRangeHost<Props>, {
		props: {
			component: BulkStatusRemove,
			carried: { ...carried, availabilityRange: carried },
			loadRange,
			props: {
				personnelByGroup: [{ groupId: 'group-1', group: 'Alpha', personnel: [person] }],
				get statusTypes() {
					return catalog();
				},
				personnelList: [person],
				onRemove: vi.fn(),
				onComplete: vi.fn(),
				...props
			}
		}
	});
}

async function selectPersonAndReview() {
	await fireEvent.click(screen.getByRole('checkbox', { name: 'Select SGT Able, Ann' }));
	const reviewButton = screen.getByRole('button', { name: 'Review Matching Entries' }) as HTMLButtonElement;

	await waitFor(() => {
		expect(reviewButton.disabled).toBe(false);
	});
	await fireEvent.click(reviewButton);
}

describe('BulkStatusRemove', () => {
	beforeEach(() => {
		availabilityStore.load([], 'org-1');
	});

	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
		departures.guards.length = 0;
	});

	const dialog = () => screen.queryByRole('alertdialog', { name: 'Discard your picks?' });
	const keepEditing = () => fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
	const discardAndLeave = () => fireEvent.click(screen.getByRole('button', { name: 'Discard and leave' }));
	const picked = () =>
		screen.getByRole('checkbox', { name: 'Select SGT Able, Ann' }).getAttribute('aria-checked') === 'true';
	const target = new URL('https://app.test/org/bravo/personnel');

	/** Presses a link out of the page and reports whether the page held the user back to ask. */
	async function tryToLeave() {
		const cancel = vi.fn();
		for (const guard of departures.guards) guard({ type: 'link', to: { url: target }, cancel });
		await Promise.resolve();
		await tick();
		return { held: cancel.mock.calls.length > 0 && dialog() !== null };
	}

	async function confirmRemoval() {
		await waitFor(() => expect(screen.getByRole('button', { name: 'Confirm Removal' })).toBeTruthy());
		await fireEvent.click(screen.getByRole('button', { name: 'Confirm Removal' }));
	}

	it('leaves out an entry a Bulk Add is still saving and removes only saved matches', async () => {
		let failSave!: () => void;
		vi.stubGlobal(
			'fetch',
			vi.fn(() => new Promise<Response>((_, reject) => (failSave = () => reject(new Error('offline')))))
		);
		const onRemove = vi.fn().mockResolvedValue({ kind: 'removed', deleted: 1 });
		renderRemove({ entries: [availabilityEntry({ id: 'availability-1' })], onRemove });
		const today = formatDate(new Date());
		const unsaved = { personnelId: person.id, statusTypeId: leave.id, startDate: today, endDate: today, note: null };
		const saving = availabilityStore.addBatch([unsaved]).catch(() => []);
		onTestFinished(async () => {
			failSave();
			await saving;
			vi.unstubAllGlobals();
		});
		await waitFor(() => expect(availabilityStore.items).toHaveLength(1));

		await selectPersonAndReview();
		await confirmRemoval();

		await waitFor(() => expect(onRemove).toHaveBeenCalledOnce());
		expect(onRemove).toHaveBeenCalledWith(['availability-1']);
	});

	it('keeps the review after a partial removal and retries only the remaining entries', async () => {
		const success = vi.spyOn(toastStore, 'success').mockImplementation(() => 'toast-id');
		const error = vi.spyOn(toastStore, 'error').mockImplementation(() => 'toast-id');
		const onRemove = vi
			.fn()
			.mockResolvedValueOnce({ kind: 'partial', deleted: 2, completedIds: ['availability-1', 'availability-2'] })
			.mockResolvedValueOnce({ kind: 'removed', deleted: 1 });
		const onComplete = vi.fn();
		renderRemove({
			entries: [
				availabilityEntry({ id: 'availability-1' }),
				availabilityEntry({ id: 'availability-2' }),
				availabilityEntry({ id: 'availability-3' })
			],
			onRemove,
			onComplete
		});

		await selectPersonAndReview();
		await confirmRemoval();

		await waitFor(() =>
			expect(error).toHaveBeenCalledWith('Removed 2 of 3 status entries — 1 remains; confirm again to retry')
		);
		expect(onComplete).not.toHaveBeenCalled();
		expect((screen.getByRole('button', { name: 'Confirm Removal' }) as HTMLButtonElement).disabled).toBe(false);

		await confirmRemoval();

		await waitFor(() => expect(onComplete).toHaveBeenCalledOnce());
		expect(onRemove).toHaveBeenNthCalledWith(2, ['availability-3']);
		expect(success).toHaveBeenCalledWith('Removed 3 status entries');
	});

	it('offers Undo for every entry removed across a partial retry, and none for one a colleague had already removed', async () => {
		const success = vi.spyOn(toastStore, 'success').mockImplementation(() => 'toast-id');
		vi.spyOn(toastStore, 'error').mockImplementation(() => 'toast-id');
		const undo = { label: 'Undo', onClick: vi.fn() };
		const undoAction = vi.fn(() => undo);
		const entries = ['availability-1', 'availability-2', 'availability-3'].map((id) => availabilityEntry({ id }));
		const onRemove = vi
			.fn()
			.mockResolvedValueOnce({ kind: 'partial', deleted: 2, completedIds: ['availability-1', 'availability-2'] })
			.mockResolvedValueOnce({ kind: 'removed', deleted: 1 });
		renderRemove({ entries: entries, onRemove, undoAction });

		await selectPersonAndReview();
		await confirmRemoval();
		await waitFor(() => expect(onRemove).toHaveBeenCalledTimes(1));
		expect(undoAction).not.toHaveBeenCalled();
		await confirmRemoval();

		await waitFor(() => expect(undoAction).toHaveBeenCalledOnce());
		expect(undoAction).toHaveBeenCalledWith({ restore: entries });
		expect(success.mock.calls[0].slice(1)).toEqual([10000, undo]);
	});

	const threeEntries = ['availability-1', 'availability-2', 'availability-3'].map((id) => availabilityEntry({ id }));

	it('lets an untouched form leave, asks once people are picked, and keeps the picks on Keep editing', async () => {
		renderRemove();
		expect(await tryToLeave()).toEqual({ held: false });

		await fireEvent.click(screen.getByRole('checkbox', { name: 'Select SGT Able, Ann' }));
		expect(await tryToLeave()).toEqual({ held: true });
		await keepEditing();
		expect(dialog()).toBeNull();
		expect(goto).not.toHaveBeenCalled();
		expect(picked()).toBe(true);

		await fireEvent.click(screen.getByRole('checkbox', { name: 'Select SGT Able, Ann' }));
		expect(await tryToLeave()).toEqual({ held: false });
	});

	it('keeps the status shown, and what counts as a change, when a colleague reorders the statuses', async () => {
		const training = { ...leave, id: 'training', name: 'Training', sortOrder: 1 };
		const shown = () => (screen.getByRole('combobox', { name: 'Status Type' }) as HTMLSelectElement).value;
		let catalog = $state.raw([leave, training]);
		renderRemove({ catalog: () => catalog });
		catalog = [training, leave];
		await tick();
		expect(shown()).toBe(leave.id);
		expect(await tryToLeave()).toEqual({ held: false });

		await fireEvent.change(screen.getByRole('combobox', { name: 'Status Type' }), { target: { value: training.id } });
		catalog = [leave, training];
		await tick();
		expect(shown()).toBe(training.id);
		expect((await tryToLeave()).held).toBe(true);
	});

	it('goes on to where the user was going on Discard, from the selection and from the review', async () => {
		renderRemove({ entries: [availabilityEntry()] });
		await selectPersonAndReview();
		await screen.findByRole('button', { name: 'Confirm Removal' });

		expect(await tryToLeave()).toEqual({ held: true });
		await keepEditing();
		expect(screen.getByRole('button', { name: 'Confirm Removal' })).toBeTruthy();

		expect((await tryToLeave()).held).toBe(true);
		await discardAndLeave();
		expect(dialog()).toBeNull();
		expect(goto).toHaveBeenCalledExactlyOnceWith(target, { replace: false });
	});

	it('says the removal is still running while it runs, then lets the user leave after a full removal', async () => {
		const info = vi.spyOn(toastStore, 'info').mockImplementation(() => 'info-toast');
		vi.spyOn(toastStore, 'success').mockImplementation(() => 'toast-id');
		let finish!: (outcome: { kind: 'removed'; deleted: number }) => void;
		const onRemove = vi.fn().mockReturnValue(new Promise((resolve) => (finish = resolve)));
		let leavingAtCompletion!: Promise<{ held: boolean }>;
		const completed = new Promise<void>((resolve) => {
			renderRemove({
				entries: [availabilityEntry()],
				onRemove,
				onComplete: () => {
					leavingAtCompletion = tryToLeave();
					resolve();
				}
			});
		});
		await selectPersonAndReview();
		await confirmRemoval();

		expect((await tryToLeave()).held).toBe(false);
		expect(info).toHaveBeenLastCalledWith('Your changes are still saving. Try again when the save finishes.');

		finish({ kind: 'removed', deleted: 1 });
		await completed;
		expect(await leavingAtCompletion).toEqual({ held: false });
		expect(screen.getByRole('button', { name: 'Confirm Removal' })).toBeTruthy();
		expect(await tryToLeave()).toEqual({ held: false });
	});

	it('keeps asking after a partial removal, because the entries left are still to be removed', async () => {
		vi.spyOn(toastStore, 'error').mockImplementation(() => 'toast-id');
		vi.spyOn(toastStore, 'success').mockImplementation(() => 'toast-id');
		const onRemove = vi
			.fn()
			.mockResolvedValueOnce({ kind: 'partial', deleted: 2, completedIds: ['availability-1', 'availability-2'] })
			.mockResolvedValueOnce({ kind: 'removed', deleted: 1 });
		renderRemove({ entries: threeEntries, onRemove });
		await selectPersonAndReview();
		await confirmRemoval();
		await vi.waitUntil(() => onRemove.mock.calls.length === 1);
		await vi.waitUntil(() => !(screen.getByRole('button', { name: 'Confirm Removal' }) as HTMLButtonElement).disabled);

		expect((await tryToLeave()).held).toBe(true);
		await keepEditing();
		expect(screen.getByRole('button', { name: 'Confirm Removal' })).toBeTruthy();

		await confirmRemoval();
		await vi.waitUntil(() => onRemove.mock.calls.length === 2);
		expect(await tryToLeave()).toEqual({ held: false });
	});
});
