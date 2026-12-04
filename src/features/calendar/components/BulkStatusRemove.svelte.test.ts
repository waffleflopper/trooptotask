// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import type { ComponentProps } from 'svelte';
import { formatDate } from '$lib/utils/dates';
import type { Personnel } from '$features/personnel/contracts';
import type { AvailabilityEntry, StatusType } from '$features/calendar/contracts';
import type { CalendarRangeData } from '$features/calendar/calendar.types';
import type { CalendarRangeOptions } from '$features/calendar/contexts/CalendarRangeCoordinator.svelte';
import { availabilityStore } from '$features/calendar/stores/availability.svelte';
import type { CalendarRangeRequest } from '$features/calendar/utils/calendarRange';
import { endOrganizationLifetime } from '$lib/stores/core';
import { toastStore } from '$lib/stores/toast.svelte';
import CalendarRangeHost from '../test-support/CalendarRangeHost.svelte';
import BulkStatusRemove from './BulkStatusRemove.svelte';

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
	...props
}: Partial<Props> & { entries?: AvailabilityEntry[]; loadRange?: LoadRange } = {}) {
	const carried = { rangeStart: '2000-01-01', rangeEnd: '2000-01-31' };
	return render(CalendarRangeHost<Props>, {
		props: {
			component: BulkStatusRemove,
			carried: { ...carried, availabilityRange: carried },
			loadRange,
			props: {
				personnelByGroup: [{ groupId: 'group-1', group: 'Alpha', personnel: [person] }],
				statusTypes: [leave],
				personnelList: [person],
				onRemove: vi.fn(),
				onComplete: vi.fn(),
				...props
			}
		}
	});
}

function heldRead() {
	let answer!: (entries: AvailabilityEntry[]) => void;
	const loadRange = vi.fn<LoadRange>(
		(_orgId, read) => new Promise((resolve) => (answer = (entries) => resolve(replyWith(entries)(read))))
	);
	return { loadRange, answer: (entries: AvailabilityEntry[]) => answer(entries) };
}

function formatDateDisplay(dateStr: string): string {
	const date = new Date(dateStr + 'T00:00:00');
	return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

async function setDate(label: string, value: string) {
	await fireEvent.input(screen.getByLabelText(label), { target: { value } });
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
	});

	it('loads the selected date range before classifying matching entries', async () => {
		const today = formatDate(new Date());
		const loadRange = vi.fn<LoadRange>(async (_orgId, read) => replyWith([availabilityEntry()])(read));

		renderRemove({ loadRange });

		await selectPersonAndReview();

		await waitFor(() => {
			expect(loadRange).toHaveBeenCalledWith('org-1', {
				rangeStart: today,
				rangeEnd: today,
				collections: ['availability']
			});
		});
		await waitFor(() => {
			expect(screen.getByText(/exact match will be removed/)).toBeTruthy();
		});
		expect(screen.queryByText('No matching status entries were found for the selected criteria.')).toBeNull();
	});

	async function confirmRemoval() {
		await waitFor(() => expect(screen.getByRole('button', { name: 'Confirm Removal' })).toBeTruthy());
		await fireEvent.click(screen.getByRole('button', { name: 'Confirm Removal' }));
	}

	it('reports the count the server deleted when another session removed one of the matches', async () => {
		const success = vi.spyOn(toastStore, 'success').mockImplementation(() => 'toast-id');
		const onRemove = vi.fn().mockResolvedValue({ kind: 'removed', deleted: 1 });
		const onComplete = vi.fn();
		renderRemove({
			entries: [availabilityEntry({ id: 'availability-1' }), availabilityEntry({ id: 'availability-2' })],
			onRemove,
			onComplete
		});

		await selectPersonAndReview();
		await confirmRemoval();

		await waitFor(() => expect(onComplete).toHaveBeenCalledOnce());
		expect(onRemove).toHaveBeenCalledWith(['availability-1', 'availability-2']);
		expect(success.mock.calls[0][0].match(/\d+/)?.[0]).toBe('1');
	});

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

	it('treats a removal that deleted nothing as complete and reports zero', async () => {
		const success = vi.spyOn(toastStore, 'success').mockImplementation(() => 'toast-id');
		const error = vi.spyOn(toastStore, 'error').mockImplementation(() => 'toast-id');
		const onComplete = vi.fn();
		renderRemove({
			entries: [availabilityEntry()],
			onRemove: vi.fn().mockResolvedValue({ kind: 'removed', deleted: 0 }),
			onComplete
		});

		await selectPersonAndReview();
		await confirmRemoval();

		await waitFor(() => expect(onComplete).toHaveBeenCalledOnce());
		expect(success.mock.calls[0][0].match(/\d+/)?.[0]).toBe('0');
		expect(error).not.toHaveBeenCalled();
	});

	it('reports a failed removal without completing so the review can be retried', async () => {
		const error = vi.spyOn(toastStore, 'error').mockImplementation(() => 'toast-id');
		const onComplete = vi.fn();
		renderRemove({
			entries: [availabilityEntry()],
			onRemove: vi.fn().mockResolvedValue({ kind: 'failed' }),
			onComplete
		});

		await selectPersonAndReview();
		await confirmRemoval();

		await waitFor(() => expect(error).toHaveBeenCalled());
		expect(onComplete).not.toHaveBeenCalled();
		expect((screen.getByRole('button', { name: 'Confirm Removal' }) as HTMLButtonElement).disabled).toBe(false);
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

	it('counts entries another session already removed once across a partial retry', async () => {
		const success = vi.spyOn(toastStore, 'success').mockImplementation(() => 'toast-id');
		vi.spyOn(toastStore, 'error').mockImplementation(() => 'toast-id');
		const onRemove = vi
			.fn()
			.mockResolvedValueOnce({ kind: 'partial', deleted: 1, completedIds: ['availability-1', 'availability-2'] })
			.mockResolvedValueOnce({ kind: 'removed', deleted: 1 });
		renderRemove({
			entries: [
				availabilityEntry({ id: 'availability-1' }),
				availabilityEntry({ id: 'availability-2' }),
				availabilityEntry({ id: 'availability-3' })
			],
			onRemove
		});

		await selectPersonAndReview();
		await confirmRemoval();
		await waitFor(() => expect(onRemove).toHaveBeenCalledTimes(1));
		await confirmRemoval();

		await waitFor(() => expect(success).toHaveBeenCalledWith('Removed 2 status entries; 1 was already gone'));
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

	it('offers no Undo when a colleague had already removed some of the matches', async () => {
		const success = vi.spyOn(toastStore, 'success').mockImplementation(() => 'toast-id');
		const undoAction = vi.fn(() => ({ label: 'Undo', onClick: vi.fn() }));
		renderRemove({
			entries: [availabilityEntry({ id: 'availability-1' }), availabilityEntry({ id: 'availability-2' })],
			onRemove: vi.fn().mockResolvedValue({ kind: 'removed', deleted: 1 }),
			undoAction
		});

		await selectPersonAndReview();
		await confirmRemoval();

		await waitFor(() => expect(success).toHaveBeenCalledOnce());
		expect(undoAction).not.toHaveBeenCalled();
		expect(success.mock.calls[0].slice(1)).toEqual([]);
	});

	it('keeps the no-matches state hidden when selected range loading fails', async () => {
		renderRemove({
			loadRange: async () => {
				throw new Error('boom');
			}
		});

		await selectPersonAndReview();

		await waitFor(() => {
			expect(screen.getByRole('alert')).toBeTruthy();
		});
		expect(screen.getByText('Unable to load status entries for the selected date range. Try again.')).toBeTruthy();
		expect(screen.queryByText('No matching status entries were found for the selected criteria.')).toBeNull();
		expect(screen.getByRole('button', { name: 'Review Matching Entries' })).toBeTruthy();
	});

	it('asks to find matches again when the read is abandoned as the Organization ends', async () => {
		const read = heldRead();
		renderRemove({ loadRange: read.loadRange });

		await selectPersonAndReview();
		await waitFor(() => expect(read.loadRange).toHaveBeenCalled());
		endOrganizationLifetime();
		read.answer([availabilityEntry()]);

		expect(await screen.findByText('Your access changed. Find matches again.')).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Confirm Removal' })).toBeNull();
	});

	it('disables review while the selected range is loading', async () => {
		const read = heldRead();

		renderRemove({ loadRange: read.loadRange });

		await selectPersonAndReview();

		await waitFor(() => {
			expect(screen.getByRole('button', { name: /Loading entries/ })).toBeTruthy();
		});
		expect((screen.getByRole('button', { name: /Loading entries/ }) as HTMLButtonElement).disabled).toBe(true);
		expect(screen.queryByText('No matching status entries were found for the selected criteria.')).toBeNull();

		read.answer([availabilityEntry()]);

		await waitFor(() => {
			expect(screen.getByText(/exact match will be removed/)).toBeTruthy();
		});
	});

	it('reviews against the criteria captured before async range loading resolves', async () => {
		const today = formatDate(new Date());
		const read = heldRead();

		renderRemove({ loadRange: read.loadRange });

		await selectPersonAndReview();
		await setDate('Start Date', '2026-02-01');
		await setDate('End Date', '2026-02-01');

		read.answer([availabilityEntry({ startDate: today, endDate: today })]);

		await waitFor(() => {
			expect(screen.getByText(/exact match will be removed/)).toBeTruthy();
		});
		expect(screen.getByText(formatDateDisplay(today))).toBeTruthy();
		expect(screen.queryByText(formatDateDisplay('2026-02-01'))).toBeNull();
	});

	it('blocks ranges longer than the calendar range endpoint supports', async () => {
		renderRemove();

		await setDate('Start Date', '2026-01-01');
		await setDate('End Date', '2027-01-02');
		await fireEvent.click(screen.getByRole('checkbox', { name: 'Select SGT Able, Ann' }));

		expect(screen.getAllByText('Remove date range cannot exceed 366 days')).toHaveLength(2);
		expect((screen.getByRole('button', { name: 'Review Matching Entries' }) as HTMLButtonElement).disabled).toBe(true);
	});

	it.each([
		['Start Date', 'Choose a start date'],
		['End Date', 'Choose an end date']
	])('guides instead of summarizing an Invalid Date when %s is cleared', async (label, guidance) => {
		renderRemove();
		await fireEvent.click(screen.getByRole('checkbox', { name: 'Select SGT Able, Ann' }));

		await setDate(label, '');

		expect(screen.queryByText(/Invalid Date/)).toBeNull();
		expect(screen.getAllByText(guidance)).toHaveLength(2);
		expect((screen.getByRole('button', { name: 'Review Matching Entries' }) as HTMLButtonElement).disabled).toBe(true);
	});

	it('keeps an archived status in the list so its entries can still be removed, and labels it', async () => {
		const archivedLeave = { ...leave, archivedAt: '2030-01-02T03:04:05Z' };
		const sick = { ...leave, id: 'sick', name: 'Sick', sortOrder: 1 };
		renderRemove({ statusTypes: [archivedLeave, sick] });

		const picker = screen.getByLabelText('Status Type') as HTMLSelectElement;

		expect(Array.from(picker.options).map((option) => option.textContent)).toEqual(['Leave (archived)', 'Sick']);
	});
});
