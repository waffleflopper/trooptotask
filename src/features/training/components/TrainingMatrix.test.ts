// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toast } from 'svelte-sonner';
import TrainingMatrix from './TrainingMatrix.svelte';
import { type Personnel } from '$features/personnel/contracts';
import type { PersonnelTraining, TrainingType } from '$features/training/training.types';
const person: Personnel = {
	id: 'person-1',
	rank: 'SGT',
	lastName: 'Smith',
	firstName: 'Jane',
	mos: '68W',
	clinicRole: 'Medic',
	groupId: 'group-1',
	groupName: 'Alpha'
};

const trainingType: TrainingType = {
	id: 'type-1',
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

vi.mock('svelte-sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('$lib/components/ui/date-picker', async () => ({
	DatePicker: (await import('$features/calendar/test-support/DatePickerInputStub.svelte')).default
}));

const AS_OF = '2026-10-25';
const ORG_ID = 'org-1';

const matrixProps = {
	title: 'All trainings',
	orgId: ORG_ID,
	asOf: AS_OF,
	goalPercent: 90
};

afterEach(() => {
	cleanup();
	vi.mocked(toast.success).mockClear();
});
async function openPopover(): Promise<HTMLElement> {
	const heading = await screen.findByText(/^Record · /);
	return heading.closest('form') as HTMLElement;
}

describe('TrainingMatrix recording popover', () => {
	const cardType: TrainingType = {
		...trainingType,
		id: 'type-card',
		name: 'Card',
		expirationMonths: null,
		expirationDateOnly: true
	};
	const foreverType: TrainingType = { ...trainingType, id: 'type-once', name: 'Once', expirationMonths: null };

	function mountRecordable(overrides: Record<string, unknown> = {}) {
		const onRecord = vi.fn().mockResolvedValue(undefined);
		const props = {
			...matrixProps,
			personnel: [person],
			trainingTypes: [trainingType, cardType, foreverType],
			trainings: [] as PersonnelTraining[],
			onRecord,
			...overrides
		};
		const view = render(TrainingMatrix, { props });
		return { view, props, onRecord };
	}

	const dateInput = (popover: HTMLElement) =>
		within(popover).getByLabelText(/Completed|Expires on/) as HTMLInputElement;

	it('records a card date as the expiration with no completion date', async () => {
		const user = userEvent.setup();
		const { onRecord } = mountRecordable();

		await user.click(screen.getByRole('button', { name: 'Smith Card: No record' }));
		const popover = await openPopover();
		await fireEvent.input(dateInput(popover), { target: { value: '2028-01-09' } });
		await user.click(within(popover).getByRole('button', { name: /^Add a note/ }));
		await user.type(within(popover).getByLabelText('Notes'), ' Front desk copy ');
		await user.click(within(popover).getByRole('button', { name: /^Save/ }));

		await waitFor(() => expect(onRecord).toHaveBeenCalledTimes(1));
		expect(onRecord).toHaveBeenCalledWith({
			personnelId: 'person-1',
			trainingTypeId: 'type-card',
			completionDate: null,
			expirationDate: '2028-01-09',
			notes: 'Front desk copy'
		});
	});

	it('marks the Soldier exempt from a type that allows it and closes on the cell', async () => {
		const user = userEvent.setup();
		const exemptable = { ...trainingType, canBeExempted: true };
		const onExempt = vi.fn().mockResolvedValue(true);
		mountRecordable({ trainingTypes: [exemptable], onExempt });
		const cell = screen.getByRole('button', { name: 'Smith CPR: No record' });

		await user.click(cell);
		const popover = await openPopover();
		await user.click(within(popover).getByRole('button', { name: 'Mark exempt' }));

		expect(onExempt).toHaveBeenCalledWith('type-1', 'person-1', true);
		await waitFor(() => expect(screen.queryByText('Record · CPR')).toBeNull());
		expect(document.activeElement).toBe(cell);
	});
});
