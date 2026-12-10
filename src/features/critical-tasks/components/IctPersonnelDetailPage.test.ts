// @vitest-environment happy-dom
import { createClientAccess, type ClientAccessFacts } from '$lib/access/clientAccess';
import { createCapabilityMap } from '$lib/access/memberAccessShape';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import IctPersonnelDetailPage from './IctPersonnelDetailPage.svelte';
import { ictTasksStore } from '$features/critical-tasks/stores/ictTasks.svelte';
import { personnelIctCompletionsStore } from '$features/critical-tasks/stores/personnelIctCompletions.svelte';
import type {
	CriticalTasksPersonnelHistoryData,
	IctTask,
	PersonnelIctCompletion
} from '$features/critical-tasks/criticalTasks.types';

const invalidateMock = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock('$app/navigation', () => ({ invalidate: invalidateMock }));

let accessFacts: ClientAccessFacts = { membershipRole: 'owner', capabilityMap: createCapabilityMap('configure') };
const org = createClientAccess(() => accessFacts);

const settings = {
	defaultExpirationMonths: 12,
	expiringSoonWarningDays: 60
};

const history: CriticalTasksPersonnelHistoryData = {
	personnel: {
		id: 'p-1',
		rank: 'SGT',
		firstName: 'Jane',
		lastName: 'Smith',
		mos: '68W',
		clinicRole: 'Medic',
		groupId: null,
		groupName: ''
	},
	rows: [
		{
			completion: {
				id: 'completion-1',
				personnelId: 'p-1',
				ictTaskId: 'task-archived',
				completedAt: '2026-04-02',
				validationMethod: 'Practical Exercise',
				validatedBy: 'SFC Jones',
				notes: 'Lane validation',
				loggedBy: 'user-1',
				createdAt: '2026-04-02T12:00:00Z'
			},
			task: null,
			taskCode: '181-105-1002',
			taskTitle: 'Evacuate casualty',
			taskArchivedAt: '2026-04-14T12:00:00Z'
		}
	]
};

const activeTask: IctTask = {
	id: 'task-active',
	taskCode: '181-105-1001',
	title: 'Perform tactical combat casualty care',
	description: null,
	mos: ['68W'],
	expirationMonths: 12,
	sortOrder: 0,
	archivedAt: null,
	createdAt: '2026-04-01T12:00:00Z'
};

const nonApplicableTask: IctTask = {
	id: 'task-not-applicable',
	taskCode: '181-105-2001',
	title: 'Infantry lane rehearsal',
	description: null,
	mos: ['11B'],
	expirationMonths: 12,
	sortOrder: 1,
	archivedAt: null,
	createdAt: '2026-04-01T12:00:00Z'
};

const secondaryActiveTask: IctTask = {
	id: 'task-secondary',
	taskCode: '181-105-1003',
	title: 'Airway management',
	description: null,
	mos: ['68W'],
	expirationMonths: 12,
	sortOrder: 1,
	archivedAt: null,
	createdAt: '2026-04-01T12:00:00Z'
};

const activeCompletion: PersonnelIctCompletion = {
	id: 'completion-active',
	personnelId: 'p-1',
	ictTaskId: 'task-active',
	completedAt: '2098-01-01',
	validationMethod: 'Demonstration',
	validatedBy: 'SFC Observer',
	notes: 'Observed on lane 2',
	loggedBy: 'user-1',
	createdAt: '2098-01-01T12:00:00Z'
};

function mockJsonResponse(body: unknown, status = 200): Response {
	return {
		ok: status >= 200 && status < 300,
		status,
		json: () => Promise.resolve(body)
	} as Response;
}

function createDeferredResponse() {
	let resolve!: (value: Response) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<Response>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

async function chooseCompletionDate(label: RegExp): Promise<void> {
	await fireEvent.click(screen.getByLabelText(/Completion Date/i));
	const day = await screen.findByRole('button', { name: label });
	await fireEvent.click(day);
}

describe('IctPersonnelDetailPage', () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-05-01T12:00:00.000Z'));
		accessFacts = { membershipRole: 'owner', capabilityMap: createCapabilityMap('configure') };
		ictTasksStore.load([], 'org-1');
		personnelIctCompletionsStore.load([], 'org-1');
	});

	afterEach(cleanup);

	afterEach(() => {
		ictTasksStore.load([], 'org-test-reset');
		personnelIctCompletionsStore.load([], 'org-test-reset');
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	it('lets Critical Tasks operators log a completion from the detail page without a reload', async () => {
		const deferred = createDeferredResponse();
		const fetchMock = vi.fn().mockReturnValue(deferred.promise);
		vi.stubGlobal('fetch', fetchMock);
		ictTasksStore.load([secondaryActiveTask], 'org-1');
		personnelIctCompletionsStore.load([], 'org-1');

		render(IctPersonnelDetailPage, {
			props: {
				org,
				settings,
				data: {
					orgId: 'org-1',
					viewer: { displayName: 'SFC Taylor Example' },
					criticalTasksPersonnelHistory: {
						...history,
						rows: []
					}
				}
			}
		});

		await fireEvent.click(screen.getByRole('button', { name: 'Record completion for 181-105-1003' }));

		expect(await screen.findByRole('dialog', { name: 'Record completion' })).toBeTruthy();

		await chooseCompletionDate(/May 10, 2026/i);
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
			expect(fetchMock).toHaveBeenCalledTimes(1);
		});

		expect(fetchMock.mock.calls[0]?.[0]).toBe('/org/org-1/api/personnel-ict-completions');
		expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
			personnelId: 'p-1',
			ictTaskId: 'task-secondary',
			completedAt: '2026-05-10',
			validationMethod: 'Practical Exercise',
			validatedBy: 'SFC Taylor Example',
			notes: 'Lane validation'
		});

		await waitFor(() => {
			expect(screen.getByRole('button', { name: 'Edit completion for 181-105-1003' })).toBeTruthy();
		});

		deferred.resolve(
			mockJsonResponse({
				id: 'completion-secondary',
				personnelId: 'p-1',
				ictTaskId: 'task-secondary',
				completedAt: '2026-05-10',
				validationMethod: 'Practical Exercise',
				validatedBy: 'SFC Taylor Example',
				notes: 'Lane validation',
				loggedBy: 'user-1',
				createdAt: '2098-02-01T12:00:00Z'
			})
		);

		await waitFor(() => {
			expect(screen.queryByRole('dialog', { name: 'Record completion' })).toBeNull();
		});
	});

	it('lets Critical Tasks operators input a task from the personnel toolbar with an MOS-scoped task search', async () => {
		const deferred = createDeferredResponse();
		const fetchMock = vi.fn().mockReturnValue(deferred.promise);
		vi.stubGlobal('fetch', fetchMock);
		ictTasksStore.load([secondaryActiveTask, nonApplicableTask], 'org-1');
		personnelIctCompletionsStore.load([], 'org-1');

		render(IctPersonnelDetailPage, {
			props: {
				org,
				settings,
				data: {
					orgId: 'org-1',
					criticalTasksPersonnelHistory: {
						...history,
						rows: []
					}
				}
			}
		});

		await fireEvent.click(screen.getByRole('button', { name: 'Record completion' }));

		expect(await screen.findByRole('dialog', { name: 'Record completion' })).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'Person' })).toBeNull();

		await fireEvent.click(screen.getByRole('button', { name: 'Critical Task' }));

		let taskList = screen.getByRole('listbox');
		expect(within(taskList).getByText('181-105-1003 Airway management')).toBeTruthy();
		expect(within(taskList).queryByText('181-105-2001 Infantry lane rehearsal')).toBeNull();

		await fireEvent.input(screen.getByRole('combobox', { name: 'Critical Task' }), {
			target: { value: 'airway' }
		});
		taskList = screen.getByRole('listbox');
		await fireEvent.click(within(taskList).getByText('181-105-1003 Airway management'));

		await chooseCompletionDate(/May 10, 2026/i);
		await fireEvent.change(screen.getByLabelText(/Validation Method/i), {
			target: { value: 'Demonstration' }
		});

		await fireEvent.click(screen.getByTestId('ict-completion-save'));

		await waitFor(() => {
			expect(fetchMock).toHaveBeenCalledTimes(1);
		});

		expect(fetchMock.mock.calls[0]?.[0]).toBe('/org/org-1/api/personnel-ict-completions');
		expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
			personnelId: 'p-1',
			ictTaskId: 'task-secondary',
			completedAt: '2026-05-10',
			validationMethod: 'Demonstration',
			validatedBy: null,
			notes: null
		});

		deferred.resolve(
			mockJsonResponse({
				id: 'completion-secondary',
				personnelId: 'p-1',
				ictTaskId: 'task-secondary',
				completedAt: '2026-05-10',
				validationMethod: 'Demonstration',
				validatedBy: null,
				notes: null,
				loggedBy: 'user-1',
				createdAt: '2098-03-01T12:00:00Z'
			})
		);

		await waitFor(() => {
			expect(screen.queryByRole('dialog', { name: 'Record completion' })).toBeNull();
		});
	});

	it('lets Critical Tasks operators edit an existing completion from the detail page', async () => {
		const deferred = createDeferredResponse();
		const fetchMock = vi.fn().mockReturnValue(deferred.promise);
		vi.stubGlobal('fetch', fetchMock);
		ictTasksStore.load([activeTask], 'org-1');
		personnelIctCompletionsStore.load([activeCompletion], 'org-1');

		render(IctPersonnelDetailPage, {
			props: {
				org,
				settings,
				data: {
					orgId: 'org-1',
					criticalTasksPersonnelHistory: {
						...history,
						rows: []
					}
				}
			}
		});

		await fireEvent.click(screen.getByRole('button', { name: 'Edit completion for 181-105-1001' }));

		expect(await screen.findByRole('dialog', { name: 'Edit completion' })).toBeTruthy();

		await fireEvent.change(screen.getByLabelText(/Validation Method/i), {
			target: { value: 'Simulation' }
		});
		await fireEvent.input(screen.getByLabelText(/Validated By/i), {
			target: { value: 'MSG Jordan Example' }
		});
		await fireEvent.input(screen.getByLabelText(/Notes \(optional\)/i), {
			target: { value: 'Corrected entry' }
		});

		await fireEvent.click(screen.getByTestId('ict-completion-save'));

		await waitFor(() => {
			expect(fetchMock).toHaveBeenCalledTimes(1);
		});

		expect(fetchMock.mock.calls[0]?.[0]).toBe('/org/org-1/api/personnel-ict-completions');
		expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: 'PUT' });
		expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
			id: 'completion-active',
			personnelId: 'p-1',
			ictTaskId: 'task-active',
			completedAt: '2098-01-01',
			validationMethod: 'Simulation',
			validatedBy: 'MSG Jordan Example',
			notes: 'Corrected entry'
		});

		const activeTable = screen.getByRole('table', { name: 'Applicable Critical Tasks' });

		await waitFor(() => {
			expect(within(activeTable).getByText('Simulation')).toBeTruthy();
			expect(within(activeTable).getByText('Corrected entry')).toBeTruthy();
		});

		deferred.resolve(
			mockJsonResponse({
				...activeCompletion,
				validationMethod: 'Simulation',
				validatedBy: 'MSG Jordan Example',
				notes: 'Corrected entry'
			})
		);

		await waitFor(() => {
			expect(screen.queryByRole('dialog', { name: 'Edit completion' })).toBeNull();
		});
	});

	describe('removing a completion', () => {
		function renderWithCompletion() {
			ictTasksStore.load([activeTask], 'org-1');
			personnelIctCompletionsStore.load([activeCompletion], 'org-1');
			render(IctPersonnelDetailPage, {
				props: {
					org,
					settings,
					data: { orgId: 'org-1', criticalTasksPersonnelHistory: { ...history, rows: [] } }
				}
			});
		}

		async function removeFromDialog(): Promise<void> {
			await fireEvent.click(screen.getByRole('button', { name: 'Edit completion for 181-105-1001' }));
			await fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
			await fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
		}

		it('sends the delete, drops the completion from the record and re-reads the workspace', async () => {
			const fetchMock = vi.fn().mockResolvedValue(mockJsonResponse({ success: true }));
			vi.stubGlobal('fetch', fetchMock);
			invalidateMock.mockClear();
			renderWithCompletion();

			await removeFromDialog();

			await waitFor(() => {
				expect(screen.getByRole('button', { name: 'Record completion for 181-105-1001' })).toBeTruthy();
			});
			expect(fetchMock).toHaveBeenCalledTimes(1);
			expect(fetchMock.mock.calls[0]?.[0]).toBe('/org/org-1/api/personnel-ict-completions');
			expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: 'DELETE' });
			expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({ id: 'completion-active' });
			expect(personnelIctCompletionsStore.items).toEqual([]);
			expect(invalidateMock).toHaveBeenCalledWith('app:critical-tasks-data');
			await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit completion' })).toBeNull());
		});

		it('shows the server refusal and keeps the completion', async () => {
			vi.stubGlobal(
				'fetch',
				vi.fn().mockResolvedValue(mockJsonResponse('Archived critical task history cannot be deleted', 400))
			);
			renderWithCompletion();

			await removeFromDialog();

			expect(await screen.findByText('Archived critical task history cannot be deleted')).toBeTruthy();
			expect(screen.getByRole('dialog', { name: 'Edit completion' })).toBeTruthy();
			expect(personnelIctCompletionsStore.items).toEqual([activeCompletion]);
		});
	});
});
