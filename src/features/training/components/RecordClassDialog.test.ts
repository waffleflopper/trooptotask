// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { Personnel } from '$features/personnel/contracts';
import type { RecordClassCandidate, RecordClassGroupFilter, TrainingBatchRecord } from '../contracts';
import type { TrainingType } from '../training.types';
import RecordClassDialog from './RecordClassDialog.svelte';
import { pressBackdrop, pressEscape } from '$lib/test-support/dialogDismissal';

vi.mock('$lib/components/ui/date-picker', async () => ({
	DatePicker: (await import('$features/calendar/test-support/DatePickerInputStub.svelte')).default
}));

function person(id: string, lastName: string): Personnel {
	return { id, rank: 'SPC', lastName, firstName: 'Ana', mos: '', clinicRole: '', groupId: null, groupName: '' };
}

const cpr: TrainingType = {
	id: 'cpr',
	name: 'CPR',
	description: null,
	expirationMonths: 12,
	warningDaysYellow: 60,
	warningDaysOrange: 30,
	appliesToRoles: [],
	appliesToMos: [],
	appliesToRanks: [],
	excludedRoles: [],
	excludedMos: [],
	excludedRanks: [],
	color: '#22c55e',
	sortOrder: 0,
	expirationDateOnly: false,
	canBeExempted: false,
	exemptPersonnelIds: [],
	isOptional: false,
	archivedAt: null
};

const people: RecordClassCandidate[] = [
	{ person: person('p-okafor', 'Okafor'), statusLabel: 'Expired 5d ago', needsClass: true },
	{ person: person('p-brooks', 'Brooks'), statusLabel: 'Current', needsClass: false },
	{ person: person('p-liang', 'Liang'), statusLabel: 'Not Done', needsClass: true }
];

type SaveRecords = (records: TrainingBatchRecord[]) => Promise<void>;

function open(
	props: {
		trainingType?: TrainingType;
		onSave?: Mock<SaveRecords>;
		candidates?: RecordClassCandidate[];
		groupFilter?: RecordClassGroupFilter;
	} = {}
) {
	const onSave = props.onSave ?? vi.fn<SaveRecords>().mockResolvedValue(undefined);
	const onClose = vi.fn();
	render(RecordClassDialog, {
		props: {
			trainingType: props.trainingType ?? cpr,
			candidates: props.candidates ?? people,
			groupFilter: props.groupFilter,
			today: '2026-10-21',
			onSave,
			onClose
		}
	});
	return { onSave, onClose };
}

afterEach(cleanup);

describe('RecordClassDialog', () => {
	it('starts with nobody checked and records only the people the recorder checks', async () => {
		const { onSave, onClose } = open();
		expect((screen.getByLabelText('Completion date') as HTMLInputElement).value).toBe('2026-10-21');
		expect(screen.getByText('Attended (0 of 3)')).toBeTruthy();
		expect((screen.getByRole('button', { name: 'Record 0' }) as HTMLButtonElement).disabled).toBe(true);

		await fireEvent.click(screen.getByLabelText(/SPC Brooks, Ana/));
		await fireEvent.input(screen.getByLabelText('Completion date'), { target: { value: '2026-10-20' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Record 1' }));

		await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
		expect(onSave.mock.calls).toEqual([
			[[{ personnelId: 'p-brooks', trainingTypeId: 'cpr', completionDate: '2026-10-20', status: 'completed' }]]
		]);
	});

	it('selects everyone who needs the class on request, and clears the selection', async () => {
		const { onSave } = open();

		await fireEvent.click(screen.getByRole('button', { name: 'Select everyone who needs it (2)' }));
		expect(screen.getByText('Attended (2 of 3)')).toBeTruthy();
		await fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
		expect(screen.getByText('Attended (0 of 3)')).toBeTruthy();
		await fireEvent.click(screen.getByRole('button', { name: 'Select everyone who needs it (2)' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Record 2' }));

		expect(onSave.mock.calls.map(([records]) => records.map((record) => record.personnelId))).toEqual([
			['p-okafor', 'p-liang']
		]);
	});

	it('closes on Escape while untouched', async () => {
		const { onClose } = open();

		await pressEscape();

		expect(onClose).toHaveBeenCalledOnce();
	});

	it.each([
		['a ticked Soldier', () => fireEvent.click(screen.getByLabelText(/SPC Brooks, Ana/))],
		[
			'a changed date',
			() => fireEvent.input(screen.getByLabelText('Completion date'), { target: { value: '2026-10-20' } })
		]
	])('keeps %s through Escape and a backdrop press', async (_name, change) => {
		const { onClose } = open();
		await change();

		await pressEscape();
		await pressBackdrop();

		expect(onClose).not.toHaveBeenCalled();
		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(onClose).toHaveBeenCalledOnce();
	});

	describe('Group filter', () => {
		const groups: Record<string, string[]> = { alpha: ['p-okafor', 'p-brooks'], bravo: ['p-liang'] };
		const groupFilter: RecordClassGroupFilter = {
			options: [
				{ value: '', label: 'All Groups' },
				{ value: 'alpha', label: 'Alpha' },
				{ value: 'bravo', label: 'Bravo' }
			],
			initial: 'alpha',
			personnelIdsIn: (groupId) => new Set(groups[groupId] ?? [])
		};

		it('opens on the given Group, selects only the Soldiers in view and records only them', async () => {
			const { onSave } = open({ groupFilter });

			expect((screen.getByLabelText('Group') as HTMLSelectElement).value).toBe('alpha');
			expect(screen.queryByLabelText(/SPC Liang, Ana/)).toBeNull();
			await fireEvent.click(screen.getByRole('button', { name: 'Select everyone who needs it (1)' }));
			await fireEvent.change(screen.getByLabelText('Group'), { target: { value: '' } });
			expect(screen.getByText('Attended (1 of 3)')).toBeTruthy();
			await fireEvent.change(screen.getByLabelText('Group'), { target: { value: 'alpha' } });
			await fireEvent.click(screen.getByRole('button', { name: 'Record 1' }));

			await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
			expect(onSave.mock.calls[0][0].map((record) => record.personnelId)).toEqual(['p-okafor']);
		});
	});
});
