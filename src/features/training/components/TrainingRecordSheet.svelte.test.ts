// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Personnel } from '$features/personnel/contracts';
import type { PersonnelTraining, TrainingType } from '$features/training/training.types';
const navigationGuard = vi.hoisted(() => ({ current: null as null | ((navigation: { cancel: () => void }) => void) }));
vi.mock('$app/navigation', () => ({
	beforeNavigate: (guard: (navigation: { cancel: () => void }) => void) => (navigationGuard.current = guard)
}));

import TrainingRecordSheet from './TrainingRecordSheet.svelte';

const ASOF = '2026-10-25';

const person: Personnel = {
	id: 'p1',
	rank: 'PFC',
	lastName: 'Brooks',
	firstName: 'Jalen',
	mos: '92Y',
	clinicRole: 'Supply',
	groupId: 'g1',
	groupName: 'Alpha'
};
function type(id: string, name: string, overrides: Partial<TrainingType> = {}): TrainingType {
	return {
		archivedAt: null,
		id,
		name,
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
		color: '#000000',
		sortOrder: 0,
		expirationDateOnly: false,
		canBeExempted: false,
		exemptPersonnelIds: [],
		isOptional: false,
		...overrides
	};
}

const types = [
	type('bls', 'BLS', { sortOrder: 0 }),
	type('cpr', 'CPR', { sortOrder: 1 }),
	type('card', 'Driver card', { sortOrder: 2, expirationDateOnly: true }),
	type('ok', 'Safety', { sortOrder: 3 }),
	type('drivers', 'Convoy', { sortOrder: 4, appliesToRoles: ['Driver'] })
];

const trainings: PersonnelTraining[] = [
	{
		id: 'r-bls',
		personnelId: 'p1',
		trainingTypeId: 'bls',
		completionDate: '2025-08-04',
		expirationDate: null,
		notes: null,
		certificateUrl: null
	},
	{
		id: 'r-ok',
		personnelId: 'p1',
		trainingTypeId: 'ok',
		completionDate: '2026-10-06',
		expirationDate: null,
		notes: null,
		certificateUrl: null
	}
];

function props(overrides: Record<string, unknown> = {}) {
	return {
		person,
		trainingTypes: types,
		trainings,
		orgId: 'org-1',
		asOf: ASOF,
		loading: false,
		profileHref: '/org/org-1/personnel/brooks',
		canExempt: true,
		canStep: { previous: true, next: true },
		onStep: vi.fn(),
		onSave: vi.fn().mockResolvedValue(undefined),
		onSaveBatch: vi.fn().mockResolvedValue(undefined),
		onRemove: vi.fn().mockResolvedValue(true),
		onToggleExempt: vi.fn().mockResolvedValue(undefined),
		onClose: vi.fn(),
		...overrides
	};
}

afterEach(cleanup);

describe('TrainingRecordSheet', () => {
	it('records Today on the Organization day, with the type interval applied', async () => {
		const onSave = vi.fn().mockResolvedValue(undefined);
		render(TrainingRecordSheet, { props: props({ onSave }) });

		await fireEvent.click(await screen.findByRole('button', { name: 'Record CPR today' }));

		await waitFor(() =>
			expect(onSave).toHaveBeenCalledExactlyOnceWith({
				personnelId: 'p1',
				trainingTypeId: 'cpr',
				completionDate: '2026-10-25',
				expirationDate: null,
				notes: null
			})
		);
	});

	it('records every Needs action type except card-date ones after the confirm states the count', async () => {
		const onSaveBatch = vi.fn().mockResolvedValue(undefined);
		render(TrainingRecordSheet, { props: props({ onSaveBatch }) });

		await fireEvent.click(await screen.findByRole('button', { name: 'Record all 2 today' }));
		const confirm = await screen.findByRole('alertdialog');
		expect(within(confirm).getByText(/2 trainings/)).toBeTruthy();
		expect(within(confirm).getByText(/card/i)).toBeTruthy();
		await fireEvent.click(within(confirm).getByRole('button', { name: 'Record 2' }));

		await waitFor(() => expect(onSaveBatch).toHaveBeenCalledOnce());
		const records = onSaveBatch.mock.calls[0][0] as Array<{ trainingTypeId: string; completionDate: string }>;
		expect(records.map((record) => record.trainingTypeId).sort()).toEqual(['bls', 'cpr']);
		expect(new Set(records.map((record) => record.completionDate))).toEqual(new Set([ASOF]));
	});

	it('exempts a Soldier from a type that allows it, and takes the exemption back', async () => {
		const onToggleExempt = vi.fn().mockResolvedValue(undefined);
		const user = userEvent.setup();
		const exemptable = type('fit', 'Fitness', { canBeExempted: true });
		const { rerender } = render(TrainingRecordSheet, {
			props: props({ trainingTypes: [exemptable], trainings: [], onToggleExempt })
		});

		await user.click(await screen.findByRole('button', { name: 'More actions for Fitness' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Exempt' }));
		expect(onToggleExempt).toHaveBeenLastCalledWith('fit', true);

		await rerender(
			props({
				trainingTypes: [{ ...exemptable, exemptPersonnelIds: ['p1'] }],
				trainings: [],
				onToggleExempt
			})
		);
		await user.click(await screen.findByRole('button', { name: 'More actions for Fitness' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Unexempt' }));
		expect(onToggleExempt).toHaveBeenLastCalledWith('fit', false);
	});

	it('removes the record behind a row only after the confirm', async () => {
		const onRemove = vi.fn().mockResolvedValue(true);
		const user = userEvent.setup();
		render(TrainingRecordSheet, { props: props({ onRemove }) });

		await user.click(await screen.findByRole('button', { name: 'More actions for Safety' }));
		await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
		expect(onRemove).not.toHaveBeenCalled();
		await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }));

		await waitFor(() => expect(onRemove).toHaveBeenCalledOnce());
		expect(onRemove.mock.calls[0][0]).toBe('r-ok');
	});

	describe('correcting a record', () => {
		it('renews an expired record from today when saved from its open form', async () => {
			const onSave = vi.fn().mockResolvedValue(undefined);
			const user = userEvent.setup();
			render(TrainingRecordSheet, { props: props({ onSave }) });

			await user.click(await screen.findByRole('button', { name: 'Save' }));

			await waitFor(() =>
				expect(onSave).toHaveBeenCalledExactlyOnceWith(
					expect.objectContaining({ trainingTypeId: 'bls', completionDate: '2026-10-25', expirationDate: null })
				)
			);
		});

		it('keeps the stored completion date when only a note changes', async () => {
			const onSave = vi.fn().mockResolvedValue(undefined);
			const user = userEvent.setup();
			render(TrainingRecordSheet, { props: props({ onSave }) });
			await user.click(await screen.findByRole('button', { name: 'More actions for Safety' }));
			await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
			await user.click(await screen.findByRole('button', { name: /Add a note/ }));
			await user.type(screen.getByLabelText('Notes'), 'Re-scanned certificate');

			await user.click(screen.getByRole('button', { name: 'Save' }));

			await waitFor(() =>
				expect(onSave).toHaveBeenCalledExactlyOnceWith({
					personnelId: 'p1',
					trainingTypeId: 'ok',
					completionDate: '2026-10-06',
					expirationDate: null,
					notes: 'Re-scanned certificate'
				})
			);
		});

		it('keeps the stored card date when only a note changes', async () => {
			const onSave = vi.fn().mockResolvedValue(undefined);
			const user = userEvent.setup();
			const stored: PersonnelTraining = {
				id: 'r-card',
				personnelId: 'p1',
				trainingTypeId: 'card',
				completionDate: null,
				expirationDate: '2027-03-15',
				notes: null,
				certificateUrl: null
			};
			render(TrainingRecordSheet, { props: props({ onSave, trainings: [...trainings, stored] }) });
			await user.click(await screen.findByRole('button', { name: 'More actions for Driver card' }));
			await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
			await user.click(await screen.findByRole('button', { name: /Add a note/ }));
			await user.type(screen.getByLabelText('Notes'), 'Renewed');

			await user.click(screen.getByRole('button', { name: 'Save' }));

			await waitFor(() =>
				expect(onSave).toHaveBeenCalledExactlyOnceWith({
					personnelId: 'p1',
					trainingTypeId: 'card',
					completionDate: null,
					expirationDate: '2027-03-15',
					notes: 'Renewed'
				})
			);
		});
	});

	describe('saving from the form', () => {
		it('holds a form save back while another save is in flight', async () => {
			const user = userEvent.setup();
			const onSave = vi.fn().mockImplementation(() => new Promise(() => {}));
			render(TrainingRecordSheet, { props: props({ onSave }) });
			await user.click(await screen.findByRole('button', { name: 'Record CPR today' }));

			await waitFor(() =>
				expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true)
			);
			expect(onSave).toHaveBeenCalledOnce();
		});
	});

	describe('exempting', () => {
		const exemptable = type('fit', 'Fitness', { canBeExempted: true });

		it('offers neither Exempt nor Unexempt to someone who cannot configure types', async () => {
			const user = userEvent.setup();
			const { rerender } = render(TrainingRecordSheet, {
				props: props({ trainingTypes: [exemptable], trainings: [], canExempt: false })
			});

			await user.click(await screen.findByRole('button', { name: 'More actions for Fitness' }));
			expect(await screen.findByRole('menuitem', { name: 'Add record' })).toBeTruthy();
			expect(screen.queryByRole('menuitem', { name: 'Exempt' })).toBeNull();
			await user.keyboard('{Escape}');

			await rerender(
				props({
					trainingTypes: [{ ...exemptable, exemptPersonnelIds: ['p1'] }],
					trainings: [],
					canExempt: false
				})
			);
			expect(screen.queryByRole('button', { name: 'More actions for Fitness' })).toBeNull();
		});
	});
});
