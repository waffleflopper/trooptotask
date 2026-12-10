// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PersonnelCriticalTaskDrawer from './PersonnelCriticalTaskDrawer.svelte';
import type { PersonnelIctCompletion } from '../criticalTasks.types';
import type { PersonnelCriticalTaskItem } from '../utils/personnelCriticalTaskItems';

const invalidateMock = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock('$app/navigation', () => ({ invalidate: invalidateMock }));
vi.mock('$lib/web/browserStorage', () => ({ getBrowserLocalStorage: () => globalThis.localStorage }));

const completion: PersonnelIctCompletion = {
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

const item: PersonnelCriticalTaskItem = {
	taskId: 'task-1',
	taskCode: '181-105-1001',
	name: 'TCCC',
	status: 'current',
	expirationDate: '2027-03-10',
	daysUntilExpiration: 300,
	cycleMonths: 12,
	latest: completion,
	history: [completion]
};

function reply(body: unknown, status = 200): Response {
	return { ok: status < 300, status, json: () => Promise.resolve(body) } as Response;
}

function renderDrawer(onSaved = vi.fn().mockResolvedValue(undefined), onClose = vi.fn()) {
	render(PersonnelCriticalTaskDrawer, {
		props: {
			orgId: 'org-1',
			personnelId: 'person-1',
			personName: 'SGT Smith',
			items: [item],
			taskId: 'task-1',
			asOf: '2026-05-01',
			canRecord: true,
			onSaved,
			onClose
		}
	});
	return { onSaved, onClose };
}

async function removeCorrection(): Promise<void> {
	await fireEvent.click(screen.getByRole('button', { name: /^Edit / }));
	await fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
	await fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
}

describe('PersonnelCriticalTaskDrawer', () => {
	beforeEach(() => localStorage.clear());
	afterEach(() => {
		cleanup();
		vi.unstubAllGlobals();
		invalidateMock.mockClear();
	});

	it('records a new completion on the viewer day with the last saved method, then refreshes both views', async () => {
		localStorage.setItem('t2t:critical-tasks:last-validation-method', 'Simulation');
		const fetchMock = vi.fn().mockResolvedValue(reply({}));
		vi.stubGlobal('fetch', fetchMock);
		const { onSaved, onClose } = renderDrawer();

		expect((screen.getByLabelText(/Validation method/i) as HTMLSelectElement).value).toBe('Simulation');
		await fireEvent.click(screen.getByRole('button', { name: 'Save completion' }));

		await waitFor(() => expect(onClose).toHaveBeenCalled());
		expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toMatchObject({
			personnelId: 'person-1',
			ictTaskId: 'task-1',
			completedAt: '2026-05-01',
			validationMethod: 'Simulation'
		});
		expect(onSaved).toHaveBeenCalled();
		expect(invalidateMock).toHaveBeenCalledWith('app:critical-tasks-data');
	});

	it('removes a completion from its history and refreshes both views', async () => {
		const fetchMock = vi.fn().mockResolvedValue(reply({ success: true }));
		vi.stubGlobal('fetch', fetchMock);
		const { onSaved } = renderDrawer();

		await removeCorrection();

		await waitFor(() => expect(onSaved).toHaveBeenCalled());
		expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: 'DELETE' });
		expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({ id: 'completion-1' });
		expect(invalidateMock).toHaveBeenCalledWith('app:critical-tasks-data');
	});

	it('shows the server refusal instead of failing silently', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue(reply('Archived personnel completion history cannot be deleted', 400))
		);
		const { onSaved } = renderDrawer();

		await removeCorrection();

		expect(await screen.findByText('Archived personnel completion history cannot be deleted')).toBeTruthy();
		expect(onSaved).not.toHaveBeenCalled();
		expect(invalidateMock).not.toHaveBeenCalled();
	});
});
