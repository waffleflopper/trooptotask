// @vitest-environment happy-dom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import AvailabilityModal from './AvailabilityModal.svelte';
import type { Personnel } from '$features/personnel/contracts';
import type { AvailabilityEntry, StatusType } from '$features/calendar/contracts';
import type { AvailabilityEditorRequest } from '$features/calendar/contexts/CalendarPageContext.svelte';
import type { SaveOutcome } from '$lib/stores/core';
import type { AvailabilityChange } from '$features/calendar/utils/availabilityMutation';

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

const person: Personnel = {
	id: 'person-1',
	firstName: 'Alex',
	lastName: 'Smith',
	rank: 'SGT',
	groupId: 'group-1',
	groupName: 'Alpha',
	clinicRole: '',
	mos: '11B'
};
const statusTypes: StatusType[] = [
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
		id: 'tdy',
		name: 'TDY',
		color: '#9f7aea',
		textColor: '#ffffff',
		shortLabel: null,
		rosterEffect: 'A',
		sortOrder: 1,
		archivedAt: null
	}
];
const existingEntry: AvailabilityEntry = {
	id: 'entry-1',
	personnelId: 'person-1',
	statusTypeId: 'leave',
	startDate: '2026-04-07',
	endDate: '2026-04-07',
	note: null
};
const onApril7: AvailabilityEditorRequest = {
	kind: 'create',
	person,
	startDate: '2026-04-07',
	endDate: '2026-04-07'
};

function renderModal(
	request: AvailabilityEditorRequest,
	overrides: {
		statusTypes?: StatusType[];
		defaultStatusTypeId?: string;
		existingEntries?: AvailabilityEntry[];
		saving?: boolean;
		onSave?: (change: AvailabilityChange) => Promise<SaveOutcome>;
	} = {}
) {
	const onSave = vi.fn(overrides.onSave ?? (async () => 'saved' as const));
	const onClose = vi.fn();
	const props = {
		request,
		statusTypes: overrides.statusTypes ?? statusTypes,
		defaultStatusTypeId: overrides.defaultStatusTypeId,
		existingEntries: overrides.existingEntries ?? [],
		saving: overrides.saving ?? false,
		onSave,
		onClose
	};
	const view = render(AvailabilityModal, { props });
	return { ...view, onSave, onClose, props };
}

describe('AvailabilityModal', () => {
	describe('with an archived status', () => {
		const archivedLeave: StatusType = { ...statusTypes[0], archivedAt: '2030-01-02T03:04:05Z' };
		const listed = [archivedLeave, statusTypes[1]];
		const optionNames = async () => {
			await fireEvent.pointerDown(screen.getByRole('button', { name: 'Status Type' }));
			return within(screen.getByRole('listbox', { name: 'Status Type' }))
				.getAllByRole('option')
				.map((option) => option.textContent?.trim());
		};

		it('leaves it out of a new entry and starts on the first active status', async () => {
			const { onSave } = renderModal(onApril7, { statusTypes: listed });

			expect(await optionNames()).toEqual(['TDY']);
			await fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
			await fireEvent.click(screen.getByRole('button', { name: 'Add Status' }));

			expect(onSave).toHaveBeenCalledExactlyOnceWith({
				kind: 'create',
				record: {
					personnelId: 'person-1',
					statusTypeId: 'tdy',
					startDate: '2026-04-07',
					endDate: '2026-04-07',
					note: null
				}
			});
		});

		it('keeps an entry on its archived status when only the note changes, and labels the choice', async () => {
			const { onSave } = renderModal(
				{ kind: 'edit', person, entry: existingEntry },
				{ statusTypes: listed, existingEntries: [existingEntry] }
			);

			expect(screen.getByRole('button', { name: 'Status Type' }).textContent).toContain('Leave (archived)');
			expect(await optionNames()).toEqual(['Leave (archived)', 'TDY']);
			await fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
			await fireEvent.input(screen.getByLabelText('Note'), { target: { value: 'Block leave' } });
			await fireEvent.click(screen.getByRole('button', { name: 'Update Status' }));

			expect(onSave).toHaveBeenCalledExactlyOnceWith({
				kind: 'update',
				entry: existingEntry,
				changes: { statusTypeId: 'leave', startDate: '2026-04-07', endDate: '2026-04-07', note: 'Block leave' }
			});
		});
	});

	it('starts from the range a quick add handed over, on the first status', async () => {
		const { onSave } = renderModal({ ...onApril7, endDate: '2026-04-09' });

		await fireEvent.input(screen.getByLabelText('Note'), { target: { value: 'JRTC prep' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Add Status' }));

		expect(onSave).toHaveBeenCalledExactlyOnceWith({
			kind: 'create',
			record: {
				personnelId: 'person-1',
				statusTypeId: 'leave',
				startDate: '2026-04-07',
				endDate: '2026-04-09',
				note: 'JRTC prep'
			}
		});
	});

	it('opens an entry from its bar ready to update it', async () => {
		const { onSave } = renderModal(
			{ kind: 'edit', person, entry: { ...existingEntry, endDate: '2026-04-10' } },
			{ existingEntries: [existingEntry] }
		);

		await fireEvent.input(screen.getByLabelText('Note'), { target: { value: 'Block leave' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Update Status' }));

		expect(onSave).toHaveBeenCalledExactlyOnceWith({
			kind: 'update',
			entry: { ...existingEntry, endDate: '2026-04-10' },
			changes: { statusTypeId: 'leave', startDate: '2026-04-07', endDate: '2026-04-10', note: 'Block leave' }
		});
	});

	it('moves an entry to the days chosen in its date pickers', async () => {
		const { onSave } = renderModal(
			{ kind: 'edit', person, entry: existingEntry },
			{ existingEntries: [existingEntry] }
		);

		await fireEvent.click(screen.getByRole('button', { name: /Start Date/ }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Wednesday, April 8, 2026' }));
		await fireEvent.click(screen.getByRole('button', { name: /End Date/ }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Friday, April 10, 2026' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Update Status' }));

		expect(onSave).toHaveBeenCalledExactlyOnceWith({
			kind: 'update',
			entry: existingEntry,
			changes: { statusTypeId: 'leave', startDate: '2026-04-08', endDate: '2026-04-10', note: null }
		});
	});

	it('keeps a refused edit of the same entry ready to retry', async () => {
		const outcomes: SaveOutcome[] = ['not-saved', 'saved'];
		const { onSave } = renderModal(
			{ kind: 'edit', person, entry: existingEntry },
			{ existingEntries: [existingEntry], onSave: async () => outcomes.shift()! }
		);

		await fireEvent.pointerDown(screen.getByRole('button', { name: 'Status Type' }));
		const tdyOption = within(screen.getByRole('listbox', { name: 'Status Type' })).getByRole('option', { name: 'TDY' });
		await fireEvent.pointerDown(tdyOption);
		await fireEvent.pointerUp(tdyOption);
		await fireEvent.input(screen.getByLabelText('Note'), { target: { value: 'Range day' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Update Status' }));
		await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
		await fireEvent.click(screen.getByRole('button', { name: 'Update Status' }));

		const retry = {
			kind: 'update',
			entry: existingEntry,
			changes: { statusTypeId: 'tdy', startDate: '2026-04-07', endDate: '2026-04-07', note: 'Range day' }
		};
		expect(onSave.mock.calls).toEqual([[retry], [retry]]);
	});

	it('removes a listed entry only after confirmation', async () => {
		const { onSave } = renderModal(onApril7, { existingEntries: [existingEntry] });

		await fireEvent.click(screen.getByRole('button', { name: 'Remove status' }));
		expect(onSave).not.toHaveBeenCalled();
		await fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

		expect(onSave).toHaveBeenCalledExactlyOnceWith({ kind: 'remove', entry: existingEntry });
	});
});

describe('AvailabilityModal — day counts', () => {
	it('counts every calendar day of a range that crosses the spring daylight-saving change', async () => {
		const originalTimezone = process.env.TZ;
		process.env.TZ = 'America/New_York';
		try {
			renderModal(
				{ kind: 'create', person, startDate: '2026-03-05', endDate: '2026-03-05' },
				{
					existingEntries: [
						{
							id: 'entry-1',
							personnelId: person.id,
							statusTypeId: 'leave',
							startDate: '2026-03-01',
							endDate: '2026-03-10',
							note: null
						}
					]
				}
			);

			expect(screen.getByText(/\(10\s+days\)/)).toBeTruthy();
			await fireEvent.click(screen.getByRole('button', { name: 'Edit status' }));
			expect(
				screen.getAllByText((_, element) => element?.textContent?.replace(/\s+/g, ' ').trim() === '10 days')
			).not.toHaveLength(0);
		} finally {
			if (originalTimezone === undefined) delete process.env.TZ;
			else process.env.TZ = originalTimezone;
		}
	});
});

describe('AvailabilityModal — adding a status before choosing who', () => {
	const adams: Personnel = { ...person, id: 'person-2', firstName: 'Jo', lastName: 'Adams', rank: 'SPC' };
	const pick: AvailabilityEditorRequest = { kind: 'pick', date: '2026-04-07', people: [person, adams] };
	const smithOut: AvailabilityEntry = { ...existingEntry, note: 'Smith block leave' };
	const adamsOut: AvailabilityEntry = { ...existingEntry, id: 'entry-2', personnelId: 'person-2', note: 'Adams TDY' };
	const entries = [smithOut, adamsOut];

	async function choose(name: string) {
		await fireEvent.click(screen.getByRole('button', { name: 'Person' }));
		await fireEvent.click(within(await screen.findByRole('listbox')).getByRole('option', { name }));
	}

	const createdFor = (personnelId: string) => ({
		kind: 'create',
		record: {
			personnelId,
			statusTypeId: 'leave',
			startDate: '2026-04-07',
			endDate: '2026-04-07',
			note: null
		}
	});

	it('saves the status for the chosen person on the tapped day', async () => {
		const { onSave, onClose } = renderModal(pick);

		await choose('SPC Adams, Jo');
		await fireEvent.click(screen.getByRole('button', { name: 'Save and close' }));

		await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
		expect(onSave).toHaveBeenCalledExactlyOnceWith(createdFor('person-2'));
	});

	it('drops an edit of the first person’s status when someone else is chosen', async () => {
		const { onSave } = renderModal(pick, { existingEntries: entries });

		await choose('SGT Smith, Alex');
		await fireEvent.click(await screen.findByRole('button', { name: 'Edit status' }));
		expect(screen.getByRole('button', { name: 'Update Status' })).toBeTruthy();
		await choose('SPC Adams, Jo');
		await fireEvent.click(await screen.findByRole('button', { name: 'Add Status' }));

		expect(screen.queryByRole('button', { name: 'Update Status' })).toBeNull();
		expect(onSave).toHaveBeenCalledExactlyOnceWith(createdFor('person-2'));
	});
});
