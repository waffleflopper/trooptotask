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

	async function confirmRemoval() {
		await waitFor(() => expect(screen.getByRole('button', { name: 'Confirm Removal' })).toBeTruthy());
		await fireEvent.click(screen.getByRole('button', { name: 'Confirm Removal' }));
	}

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
});
