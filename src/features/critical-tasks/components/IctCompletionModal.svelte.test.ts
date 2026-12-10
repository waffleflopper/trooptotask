// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import IctCompletionModal from './IctCompletionModal.svelte';
import { toastStore } from '$lib/stores/toast.svelte';
import { StoreRequestError } from '$lib/stores/core';
import type { IctTask, PersonnelIctCompletion } from '$features/critical-tasks/criticalTasks.types';
import type { Personnel } from '$features/personnel/contracts';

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

const task: IctTask = {
	id: 'task-1',
	taskCode: '181-105-1001',
	title: 'TCCC',
	description: null,
	mos: ['68W'],
	expirationMonths: 12,
	sortOrder: 1,
	archivedAt: null,
	createdAt: '2026-04-01T00:00:00.000Z'
};

vi.mock('$lib/web/browserStorage', () => ({ getBrowserLocalStorage: () => globalThis.localStorage }));

function renderModal(
	props: Partial<{
		person: Personnel | null;
		task: IctTask | null;
		personnelOptions: Personnel[];
		taskOptions: IctTask[];
		completions: PersonnelIctCompletion[];
		existingCompletion: PersonnelIctCompletion;
		currentUserDisplayName: string | null;
		onSave: (
			data: Omit<PersonnelIctCompletion, 'id' | 'loggedBy' | 'createdAt'>,
			existingId?: string
		) => void | Promise<void>;
		onRemove: (id: string) => void | Promise<void>;
		onClose: () => void;
	}> = {}
) {
	return render(IctCompletionModal, {
		props: {
			person,
			task,
			settings: {
				defaultExpirationMonths: 12,
				expiringSoonWarningDays: 60
			},
			currentUserDisplayName: 'SFC Taylor Example',
			onSave: vi.fn().mockResolvedValue(undefined),
			onClose: vi.fn(),
			...props
		}
	});
}

async function chooseDate(label: RegExp): Promise<void> {
	await fireEvent.click(screen.getByLabelText(/Completion Date/i));
	const day = await screen.findByRole('button', { name: label });
	await fireEvent.click(day);
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date(2026, 4, 1, 12));
	localStorage.clear();
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.useRealTimers();
});

describe('IctCompletionModal', () => {
	it('edits the latest capture for the selected pair, breaking same-date ties by log time', async () => {
		const onSave = vi.fn().mockResolvedValue(undefined);
		const capture: PersonnelIctCompletion = {
			id: 'same-date-earlier-log',
			personnelId: person.id,
			ictTaskId: task.id,
			completedAt: '2026-04-02',
			validationMethod: 'Demonstration',
			validatedBy: null,
			notes: 'Selected capture',
			loggedBy: null,
			createdAt: '2026-04-02T10:00:00Z'
		};
		renderModal({
			onSave,
			completions: [
				{ ...capture, id: 'backdated-later-log', completedAt: '2026-04-01', createdAt: '2099-01-01T12:00:00Z' },
				{ ...capture, id: 'same-date-latest-log', createdAt: '2026-04-02T11:00:00Z' },
				capture,
				{ ...capture, id: 'another-person', personnelId: 'person-2', completedAt: '2026-05-01' }
			]
		});

		await fireEvent.click(screen.getByTestId('ict-completion-save'));
		await waitFor(() => {
			expect(onSave).toHaveBeenCalledWith(
				expect.objectContaining({
					completedAt: '2026-04-02',
					validationMethod: 'Demonstration',
					notes: 'Selected capture'
				}),
				'same-date-latest-log'
			);
		});
	});

	it('autofills the validator and submits the completion payload', async () => {
		const onSave = vi.fn().mockResolvedValue(undefined);
		const onClose = vi.fn();
		const successSpy = vi.spyOn(toastStore, 'success').mockImplementation(() => 'toast-id');

		renderModal({ onSave, onClose });

		await chooseDate(/May 10, 2026/i);
		await fireEvent.change(screen.getByLabelText(/Validation Method/i), {
			target: { value: 'Practical Exercise' }
		});
		await fireEvent.click(screen.getByLabelText('I am the validator'));
		await waitFor(() => {
			expect((screen.getByLabelText(/Validated By/i) as HTMLInputElement).value).toBe('SFC Taylor Example');
		});
		await fireEvent.input(screen.getByLabelText(/Notes \(optional\)/i), {
			target: { value: 'Lane validation' }
		});

		await fireEvent.click(screen.getByTestId('ict-completion-save'));

		await waitFor(() => {
			expect(onSave).toHaveBeenCalledWith(
				{
					personnelId: 'person-1',
					ictTaskId: 'task-1',
					completedAt: '2026-05-10',
					validationMethod: 'Practical Exercise',
					validatedBy: 'SFC Taylor Example',
					notes: 'Lane validation'
				},
				undefined
			);
			expect(successSpy).toHaveBeenCalledTimes(1);
			expect(onClose).toHaveBeenCalledTimes(1);
		});
	});

	it('loads edit mode values and updates the existing completion without duplicating it', async () => {
		const onSave = vi.fn().mockResolvedValue(undefined);
		const onClose = vi.fn();
		const existingCompletion: PersonnelIctCompletion = {
			id: 'completion-1',
			personnelId: 'person-1',
			ictTaskId: 'task-1',
			completedAt: '2097-03-10',
			validationMethod: 'Lecture',
			validatedBy: 'MSG Jordan Example',
			notes: 'Initial entry',
			loggedBy: null,
			createdAt: '2026-04-02T00:00:00.000Z'
		};

		renderModal({ existingCompletion, onSave, onClose, currentUserDisplayName: 'SFC Taylor Example' });

		expect(screen.getByRole('dialog', { name: 'Edit completion' })).toBeTruthy();
		await waitFor(() => {
			expect(screen.getByText('Mar 10, 2097')).toBeTruthy();
		});
		expect((screen.getByLabelText(/Validation Method/i) as HTMLSelectElement).value).toBe('Lecture');
		expect((screen.getByLabelText(/Validated By/i) as HTMLInputElement).value).toBe('MSG Jordan Example');
		expect(screen.getByText('2098-03-10')).toBeTruthy();

		await fireEvent.change(screen.getByLabelText(/Validation Method/i), {
			target: { value: 'Simulation' }
		});
		await fireEvent.input(screen.getByLabelText(/Validated By/i), {
			target: { value: 'SFC Taylor Example' }
		});
		await fireEvent.input(screen.getByLabelText(/Notes \(optional\)/i), {
			target: { value: 'Corrected entry' }
		});

		await fireEvent.click(screen.getByTestId('ict-completion-save'));

		await waitFor(() => {
			expect(onSave).toHaveBeenCalledWith(
				{
					personnelId: 'person-1',
					ictTaskId: 'task-1',
					completedAt: '2097-03-10',
					validationMethod: 'Simulation',
					validatedBy: 'SFC Taylor Example',
					notes: 'Corrected entry'
				},
				'completion-1'
			);
			expect(onClose).toHaveBeenCalledTimes(1);
		});
	});

	describe('defaults for a new completion', () => {
		const existing: PersonnelIctCompletion = {
			id: 'completion-1',
			personnelId: 'person-1',
			ictTaskId: 'task-1',
			completedAt: '2026-03-10',
			validationMethod: 'Lecture',
			validatedBy: null,
			notes: null,
			loggedBy: null,
			createdAt: '2026-03-10T00:00:00.000Z'
		};

		it('opens on today and the last saved method, saves them as they are, and is not dirty until touched', async () => {
			localStorage.setItem('t2t:critical-tasks:last-validation-method', 'Simulation');
			const onSave = vi.fn().mockResolvedValue(undefined);
			renderModal({ onSave });

			expect((screen.getByLabelText(/Validation Method/i) as HTMLSelectElement).value).toBe('Simulation');
			expect(screen.getByText('May 1, 2026')).toBeTruthy();
			expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();

			await fireEvent.click(screen.getByTestId('ict-completion-save'));
			await waitFor(() => {
				expect(onSave).toHaveBeenCalledWith(
					expect.objectContaining({ completedAt: '2026-05-01', validationMethod: 'Simulation' }),
					undefined
				);
			});
		});

		it('remembers the method of the completion just saved for the next one', async () => {
			renderModal();
			expect((screen.getByLabelText(/Validation Method/i) as HTMLSelectElement).value).toBe('');
			await fireEvent.change(screen.getByLabelText(/Validation Method/i), { target: { value: 'Case Study' } });
			expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
			await fireEvent.click(screen.getByTestId('ict-completion-save'));
			await waitFor(() => expect(localStorage.getItem('t2t:critical-tasks:last-validation-method')).toBe('Case Study'));

			cleanup();
			renderModal();
			expect((screen.getByLabelText(/Validation Method/i) as HTMLSelectElement).value).toBe('Case Study');
		});

		it('starts the next task fresh when the task changes before saving', async () => {
			const otherTask: IctTask = { ...task, id: 'task-2', taskCode: '181-105-1002', title: 'Litter carry' };
			localStorage.setItem('t2t:critical-tasks:last-validation-method', 'Simulation');
			const onSave = vi.fn().mockResolvedValue(undefined);
			renderModal({ onSave, task: null, taskOptions: [task, otherTask] });

			await fireEvent.click(screen.getByRole('button', { name: 'Critical Task' }));
			await fireEvent.click(screen.getByRole('option', { name: /TCCC/ }));
			await fireEvent.input(screen.getByLabelText(/Notes \(optional\)/i), { target: { value: 'For TCCC only' } });
			await fireEvent.click(screen.getByRole('button', { name: 'Critical Task' }));
			await fireEvent.click(screen.getByRole('option', { name: /Litter carry/ }));

			expect((screen.getByLabelText(/Notes \(optional\)/i) as HTMLTextAreaElement).value).toBe('');
			await fireEvent.click(screen.getByTestId('ict-completion-save'));
			await waitFor(() => {
				expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ ictTaskId: 'task-2', notes: null }), undefined);
			});
		});

		it('keeps the stored values when editing an existing completion', () => {
			localStorage.setItem('t2t:critical-tasks:last-validation-method', 'Simulation');
			renderModal({ existingCompletion: existing });

			expect((screen.getByLabelText(/Validation Method/i) as HTMLSelectElement).value).toBe('Lecture');
			expect(screen.getByText('Mar 10, 2026')).toBeTruthy();
		});
	});

	describe('removing a completion', () => {
		const existing: PersonnelIctCompletion = {
			id: 'completion-1',
			personnelId: 'person-1',
			ictTaskId: 'task-1',
			completedAt: '2026-03-10',
			validationMethod: 'Lecture',
			validatedBy: null,
			notes: null,
			loggedBy: null,
			createdAt: '2026-03-10T00:00:00.000Z'
		};

		async function confirmRemove(): Promise<void> {
			await fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
			await fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
		}

		it('asks first, removes the completion and closes', async () => {
			const onRemove = vi.fn().mockResolvedValue(undefined);
			const onClose = vi.fn();
			renderModal({ existingCompletion: existing, onRemove, onClose });

			await fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
			expect(onRemove).not.toHaveBeenCalled();
			await fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));

			await waitFor(() => {
				expect(onRemove).toHaveBeenCalledWith('completion-1');
				expect(onClose).toHaveBeenCalledTimes(1);
			});
		});

		it('shows the server refusal and stays open', async () => {
			const onRemove = vi
				.fn()
				.mockRejectedValue(new StoreRequestError('Archived critical task history cannot be deleted', 400, true));
			const onClose = vi.fn();
			renderModal({ existingCompletion: existing, onRemove, onClose });

			await confirmRemove();

			expect(await screen.findByText('Archived critical task history cannot be deleted')).toBeTruthy();
			expect(onClose).not.toHaveBeenCalled();
		});

		it('offers no Remove for a new completion', () => {
			renderModal({ onRemove: vi.fn() });
			expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
		});
	});
});
