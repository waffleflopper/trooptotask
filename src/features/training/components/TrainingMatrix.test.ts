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

const persistedTraining: PersonnelTraining = {
	id: 'training-1',
	personnelId: person.id,
	trainingTypeId: trainingType.id,
	completionDate: '2098-01-01',
	expirationDate: '2099-01-01',
	notes: null,
	certificateUrl: null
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

function record({ expirationDate = '2027-06-15', ...overrides }: Partial<PersonnelTraining> = {}): PersonnelTraining {
	const completionDate = `${Number(expirationDate?.slice(0, 4)) - 1}${expirationDate?.slice(4)}`;
	return { ...persistedTraining, completionDate, expirationDate: null, ...overrides };
}

afterEach(() => {
	cleanup();
	vi.mocked(toast.success).mockClear();
});
function mountedNames(): string[] {
	return screen
		.getAllByRole('rowheader')
		.map((header) => header.textContent?.trim() ?? '')
		.filter((text) => text.startsWith('SGT '))
		.map((text) => text.replace(/^SGT /, ''));
}

async function openPopover(): Promise<HTMLElement> {
	const heading = await screen.findByText(/^Record · /);
	return heading.closest('form') as HTMLElement;
}

function named(lastName: string, id = `person-${lastName}`): Personnel {
	return { ...person, id, lastName };
}

describe('TrainingMatrix display options', () => {
	const display = { matrixColorAll: false, matrixCurrentMark: 'date', matrixNeedsActionOnly: false } as const;

	it('shows only the Soldiers needing action while the group share still counts everyone', () => {
		const people = [
			{ ...named('Adams'), groupName: 'Alpha' },
			{ ...named('Baker'), groupName: 'Alpha' }
		];
		render(TrainingMatrix, {
			props: {
				...matrixProps,
				personnel: people,
				trainingTypes: [trainingType],
				trainings: [record({ id: 't-a', personnelId: 'person-Adams', expirationDate: '2027-06-15' })],
				groupBy: { key: (p) => p.groupName ?? '' },
				display: { ...display, matrixNeedsActionOnly: true }
			}
		});

		expect(mountedNames()).toEqual(['Baker, Jane']);
		const band = screen.getByRole('button', { name: /Alpha/ });
		expect(band.textContent).toContain('1 of 2');
		expect(band.closest('tr')?.textContent).toContain('50%');
	});
});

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

	it('defaults the completion date to the Organization day and previews the new lapse for a months type', async () => {
		mountRecordable();

		await fireEvent.click(screen.getByRole('button', { name: 'Smith CPR: No record' }));
		const popover = await openPopover();

		expect(within(popover).getByText('Record · CPR')).toBeTruthy();
		expect(within(popover).getByText('12 mo')).toBeTruthy();
		expect(within(popover).getByText('No record')).toBeTruthy();
		expect(dateInput(popover).value).toBe('2026-10-25');
		expect(within(popover).getByText('Today')).toBeTruthy();
		expect(within(popover).getByText('Current until 25 Oct 2027')).toBeTruthy();
	});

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

	it('offers no exemption for a type that does not allow one, or to a viewer who cannot exempt', async () => {
		const user = userEvent.setup();
		const { view } = mountRecordable({ trainingTypes: [trainingType], onExempt: vi.fn() });

		await user.click(screen.getByRole('button', { name: 'Smith CPR: No record' }));
		expect(within(await openPopover()).queryByRole('button', { name: 'Mark exempt' })).toBeNull();
		view.unmount();

		mountRecordable({ trainingTypes: [{ ...trainingType, canBeExempted: true }] });
		await user.click(screen.getByRole('button', { name: 'Smith CPR: No record' }));
		expect(within(await openPopover()).queryByRole('button', { name: 'Mark exempt' })).toBeNull();
	});

	it('does not open a popover when the viewer cannot record', async () => {
		render(TrainingMatrix, {
			props: { ...matrixProps, personnel: [person], trainingTypes: [trainingType], trainings: [] }
		});

		expect(screen.queryByRole('button', { name: 'Smith CPR: No record' })).toBeNull();
		expect(screen.getByLabelText('Smith CPR: No record')).toBeTruthy();
	});
});
