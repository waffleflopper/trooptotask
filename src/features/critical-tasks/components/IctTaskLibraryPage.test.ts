// @vitest-environment happy-dom
import { createClientAccess, type ClientAccessFacts } from '$lib/access/clientAccess';
import { createCapabilityMap } from '$lib/access/memberAccessShape';
import { cleanup, fireEvent, render, screen, waitFor, within, act } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import IctTaskLibraryPage from './IctTaskLibraryPage.svelte';
import { ictTasksStore } from '$features/critical-tasks/stores/ictTasks.svelte';
import { personnelIctCompletionsStore } from '$features/critical-tasks/stores/personnelIctCompletions.svelte';
import type { IctTask, PersonnelIctCompletion } from '$features/critical-tasks/criticalTasks.types';
import { CRITICAL_TASK_WRITE_UNCONFIRMED_MESSAGE } from '$features/critical-tasks/contracts';
import { toastStore } from '$lib/stores/toast.svelte';
const { gotoMock } = vi.hoisted(() => ({ gotoMock: vi.fn() }));
vi.mock('$app/navigation', async (importOriginal) => ({
	...(await importOriginal<typeof import('$app/navigation')>()),
	goto: gotoMock
}));

let accessFacts: ClientAccessFacts = { membershipRole: 'owner' };
const org = createClientAccess(() => accessFacts);
const importHref = '/org/unit/critical-tasks/library/import';
const workspaceSettings = { defaultExpirationMonths: 12, expiringSoonWarningDays: 60 };

const activeTask: IctTask = {
	id: 'task-1',
	taskCode: '181-105-1001',
	title: 'Perform tactical combat casualty care',
	description: 'Aid under fire',
	category: 'Casualty Care',
	mos: ['68W'],
	expirationMonths: 12,
	sortOrder: 2,
	archivedAt: null,
	createdAt: '2026-04-01T12:00:00Z'
};

const archivedTask: IctTask = {
	...activeTask,
	id: 'task-archived',
	taskCode: '181-105-9999',
	title: 'Archived task',
	archivedAt: '2026-04-02T12:00:00Z'
};

const infantryTask: IctTask = {
	...activeTask,
	id: 'task-infantry',
	taskCode: '071-COM-1001',
	title: 'React to contact',
	description: null,
	mos: ['11B'],
	expirationMonths: null,
	sortOrder: 1
};

const allMosTask: IctTask = {
	...activeTask,
	id: 'task-all-mos',
	taskCode: '071-COM-2001',
	title: 'Submit readiness report',
	description: null,
	mos: [],
	expirationMonths: null,
	sortOrder: 3
};

const completions = [
	{ id: 'c1', ictTaskId: 'task-1' },
	{ id: 'c2', ictTaskId: 'task-1' }
] as PersonnelIctCompletion[];

describe('IctTaskLibraryPage', () => {
	beforeEach(() => {
		accessFacts = { membershipRole: 'owner' };
		ictTasksStore.load([activeTask, archivedTask], 'org-1');
		personnelIctCompletionsStore.load(completions, 'org-1');
	});

	afterEach(() => {
		vi.restoreAllMocks();
		cleanup();
		ictTasksStore.load([], 'org-test-reset');
		personnelIctCompletionsStore.load([], 'org-test-reset');
	});

	it('denies library configuration to Critical Tasks viewers', () => {
		accessFacts = {
			membershipRole: 'owner',
			capabilityMap: { ...createCapabilityMap('configure'), criticalTasks: 'view' }
		};

		render(IctTaskLibraryPage, { props: { org, data: { orgId: 'org-1' }, importHref, settings: workspaceSettings } });

		expect(screen.getByRole('heading', { name: 'Access Restricted' })).toBeTruthy();
		expect(screen.queryByRole('list', { name: 'ICT task library' })).toBeNull();
		expect(screen.queryByRole('link', { name: 'Import' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'New Task' })).toBeNull();
	});

	it('opens the Critical Tasks defaults dialog from the toolbar for managers only', async () => {
		const data = { orgId: 'org-1' };
		const settings = { defaultExpirationMonths: 12, expiringSoonWarningDays: 60 };
		const view = render(IctTaskLibraryPage, { props: { org, data, importHref, settings } });

		await fireEvent.click(screen.getByRole('button', { name: 'Defaults' }));
		const dialog = await screen.findByRole('dialog', { name: 'Critical Tasks Defaults' });
		expect((within(dialog).getByLabelText('Default expiration') as HTMLInputElement).value).toBe('12');
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
		await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Defaults' })));
		await fireEvent.click(screen.getByRole('button', { name: 'New Task' }));
		expect((screen.getByRole('button', { name: 'Defaults' }) as HTMLButtonElement).disabled).toBe(true);
		view.unmount();

		accessFacts = {
			membershipRole: 'owner',
			capabilityMap: { ...createCapabilityMap('configure'), criticalTasks: 'view' }
		};
		render(IctTaskLibraryPage, { props: { org, data, importHref, settings } });
		expect(screen.queryByRole('button', { name: 'Defaults' })).toBeNull();
	});

	it('discards an unsaved task draft when the Organization changes', async () => {
		const view = render(IctTaskLibraryPage, {
			props: { org, data: { orgId: 'org-1' }, importHref, settings: workspaceSettings }
		});
		await fireEvent.click(screen.getByRole('button', { name: 'New Task' }));
		await fireEvent.input(screen.getByLabelText('Task code'), { target: { value: 'A-PRIVATE-TASK' } });
		await fireEvent.input(screen.getByLabelText('Title'), { target: { value: 'A task draft' } });

		ictTasksStore.load([{ ...activeTask, id: 'task-b', taskCode: 'B-EXISTING' }], 'org-2');
		personnelIctCompletionsStore.load([], 'org-2');
		await view.rerender({ org, data: { orgId: 'org-2' }, importHref, settings: workspaceSettings });

		await waitFor(() => expect(screen.queryByRole('heading', { name: 'New ICT Task' })).toBeNull());
		await fireEvent.click(screen.getByRole('button', { name: 'New Task' }));
		expect((screen.getByLabelText('Task code') as HTMLInputElement).value).toBe('');
		expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('');
	});

	describe('reordering', () => {
		type ReplyOutcome = 'saved' | 'refused' | 'lost' | 'held';
		const ORDER_CHANGED = 'The task order changed before this move was saved. Reload to see the current order.';
		const BEFORE = { '071-COM-1001': 1, '181-105-1001': 2, '071-COM-2001': 3 };
		const MOVED = { '071-COM-1001': 1, '181-105-1001': 3, '071-COM-2001': 2 };
		const ORDER_COMMAND = 'POST /org/org-1/api/ict-tasks/order';

		function libraryProvider(outcomes: ReplyOutcome[] = []) {
			const saved = new Map(ictTasksStore.items.map((task) => [task.id, { ...task }]));
			const requests: string[] = [];
			let releaseHeld = () => {};
			const json = (status: number, body: unknown) =>
				new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

			function commit(url: string, body: Record<string, unknown>): Response {
				if (url.endsWith('/api/ict-tasks')) {
					const { id, ...patch } = body as { id: string } & Partial<IctTask>;
					saved.set(id, { ...saved.get(id)!, ...patch });
					return json(200, saved.get(id));
				}
				const changes = body.changes as Array<{ id: string; expectedSortOrder: number; sortOrder: number }>;
				if (changes.some((change) => saved.get(change.id)?.sortOrder !== change.expectedSortOrder)) {
					return json(409, { message: ORDER_CHANGED });
				}
				for (const change of changes) saved.set(change.id, { ...saved.get(change.id)!, sortOrder: change.sortOrder });
				return json(
					200,
					changes.map((change) => saved.get(change.id))
				);
			}

			vi.stubGlobal(
				'fetch',
				vi.fn(async (url: string, init: RequestInit) => {
					const outcome = outcomes[requests.length] ?? 'saved';
					requests.push(`${init.method} ${url}`);
					if (outcome === 'refused') return json(409, { message: 'Refused by the provider' });
					const reply = commit(url, JSON.parse(String(init.body)));
					if (outcome === 'lost') throw new TypeError('Failed to fetch');
					if (outcome === 'held') await new Promise<void>((resolve) => (releaseHeld = resolve));
					return reply;
				})
			);
			return {
				requests,
				release: () => releaseHeld(),
				sortOrders: () => Object.fromEntries([...saved.values()].map((task) => [task.taskCode, task.sortOrder]))
			};
		}

		function displayedOrder(): string[] {
			return screen
				.getAllByRole('button', { name: /^Move .* up$/ })
				.map((button) => button.getAttribute('aria-label')!.split(' ')[1]);
		}

		beforeEach(() => {
			ictTasksStore.load([infantryTask, activeTask, allMosTask], 'org-1');
		});

		afterEach(() => {
			vi.unstubAllGlobals();
		});

		it.each([
			{
				replies: ['saved', 'saved'],
				saved: MOVED,
				shown: ['071-COM-1001', '071-COM-2001', '181-105-1001'],
				feedback: null
			},
			{
				replies: ['refused'],
				saved: BEFORE,
				shown: ['071-COM-1001', '181-105-1001', '071-COM-2001'],
				feedback: 'Refused by the provider'
			},
			{
				replies: ['lost'],
				saved: MOVED,
				shown: ['071-COM-1001', '181-105-1001', '071-COM-2001'],
				feedback: CRITICAL_TASK_WRITE_UNCONFIRMED_MESSAGE
			}
		] as Array<{ replies: ReplyOutcome[]; saved: Record<string, number>; shown: string[]; feedback: string | null }>)(
			'saves the whole move or none of it with one command when replies are $replies',
			async ({ replies, saved, shown, feedback }) => {
				const provider = libraryProvider(replies);
				const error = vi.spyOn(toastStore, 'error');
				render(IctTaskLibraryPage, {
					props: { org, data: { orgId: 'org-1' }, importHref, settings: workspaceSettings }
				});

				await fireEvent.click(screen.getByRole('button', { name: 'Move 181-105-1001 down' }));

				await waitFor(() => expect(error.mock.calls.flat()).toEqual(feedback ? [feedback] : []));
				await waitFor(() => expect(displayedOrder()).toEqual(shown));
				expect(provider.sortOrders()).toEqual(saved);
				expect(provider.requests).toEqual([ORDER_COMMAND]);
			}
		);

		it('completes the move for the original Organization when the scope changes before its reply', async () => {
			const provider = libraryProvider(['held']);
			const error = vi.spyOn(toastStore, 'error');
			const view = render(IctTaskLibraryPage, {
				props: { org, data: { orgId: 'org-1' }, importHref, settings: workspaceSettings }
			});

			await fireEvent.click(screen.getByRole('button', { name: 'Move 181-105-1001 down' }));
			await waitFor(() => expect(provider.requests).toHaveLength(1));
			await view.rerender({ org, data: { orgId: 'org-2' }, importHref, settings: workspaceSettings });
			await act(async () => provider.release());
			await new Promise((resolve) => setTimeout(resolve, 0));

			expect(provider.sortOrders()).toEqual(MOVED);
			expect(provider.requests).toEqual([ORDER_COMMAND]);
			expect(error).not.toHaveBeenCalled();
		});

		it('refuses a repeated move from a stale view instead of moving the tasks back', async () => {
			const provider = libraryProvider(['lost']);
			const error = vi.spyOn(toastStore, 'error');
			render(IctTaskLibraryPage, { props: { org, data: { orgId: 'org-1' }, importHref, settings: workspaceSettings } });

			await fireEvent.click(screen.getByRole('button', { name: 'Move 181-105-1001 down' }));
			await waitFor(() => expect(error).toHaveBeenCalledWith(CRITICAL_TASK_WRITE_UNCONFIRMED_MESSAGE));
			await fireEvent.click(screen.getByRole('button', { name: 'Move 181-105-1001 down' }));

			await waitFor(() => expect(error).toHaveBeenLastCalledWith(ORDER_CHANGED));
			expect(provider.sortOrders()).toEqual(MOVED);
			expect(provider.requests).toEqual([ORDER_COMMAND, ORDER_COMMAND]);
		});
	});

	it('creates task metadata with normalized MOS applicability and optional expiration override', async () => {
		const add = vi.spyOn(ictTasksStore, 'add').mockResolvedValue({
			...activeTask,
			id: 'task-new',
			taskCode: '181-105-2000',
			title: 'Evacuate casualty',
			mos: ['68W', '18D'],
			sortOrder: 3
		});

		render(IctTaskLibraryPage, { props: { org, data: { orgId: 'org-1' }, importHref, settings: workspaceSettings } });

		await fireEvent.click(screen.getByRole('button', { name: 'New Task' }));
		await fireEvent.input(screen.getByLabelText('Task code'), { target: { value: '181-105-2000' } });
		await fireEvent.input(screen.getByLabelText('Title'), { target: { value: 'Evacuate casualty' } });
		await fireEvent.input(screen.getByLabelText('Description'), { target: { value: 'Move under fire' } });
		await fireEvent.input(screen.getByLabelText('Category'), { target: { value: ' Casualty Care ' } });
		await fireEvent.input(screen.getByLabelText('MOS applicability'), { target: { value: '68w, 18D, 68W' } });
		await fireEvent.input(screen.getByLabelText('Expiration override'), { target: { value: '18' } });
		await fireEvent.input(screen.getByLabelText('Sort order'), { target: { value: '3' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Create Task' }));

		expect(add).toHaveBeenCalledWith(
			expect.objectContaining({
				taskCode: '181-105-2000',
				title: 'Evacuate casualty',
				description: 'Move under fire',
				category: 'Casualty Care',
				mos: ['68W', '18D'],
				expirationMonths: 18,
				sortOrder: 3,
				archivedAt: null
			})
		);
	});

	it('edits task metadata without touching completion history', async () => {
		const update = vi.spyOn(ictTasksStore, 'updateOrThrow').mockResolvedValue(true);

		render(IctTaskLibraryPage, { props: { org, data: { orgId: 'org-1' }, importHref, settings: workspaceSettings } });

		await fireEvent.click(screen.getByRole('button', { name: /Perform tactical combat casualty care/ }));
		await fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
		await fireEvent.input(screen.getByLabelText('Title'), { target: { value: 'Updated title' } });
		await fireEvent.input(screen.getByLabelText('Category'), { target: { value: '' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

		expect(update).toHaveBeenCalledWith(
			'task-1',
			expect.objectContaining({
				title: 'Updated title',
				category: null
			})
		);
		expect(personnelIctCompletionsStore.items).toHaveLength(2);
	});

	it('keeps the edit draft and shows the public uncertainty message when the save reply is lost', async () => {
		const fetchMock = vi.fn().mockResolvedValue(
			new Response(JSON.stringify({ message: CRITICAL_TASK_WRITE_UNCONFIRMED_MESSAGE }), {
				status: 503,
				headers: { 'Content-Type': 'application/json' }
			})
		);
		vi.stubGlobal('fetch', fetchMock);
		const success = vi.spyOn(toastStore, 'success');

		render(IctTaskLibraryPage, { props: { org, data: { orgId: 'org-1' }, importHref, settings: workspaceSettings } });

		await fireEvent.click(screen.getByRole('button', { name: /Perform tactical combat casualty care/ }));
		await fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
		await fireEvent.input(screen.getByLabelText('Title'), { target: { value: 'Draft title' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

		expect(await screen.findByText(CRITICAL_TASK_WRITE_UNCONFIRMED_MESSAGE)).toBeTruthy();
		expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Draft title');
		expect(screen.getByRole('button', { name: 'Save Changes' })).toBeTruthy();
		expect(success).not.toHaveBeenCalled();
	});

	it('warns with tied personnel completion count before soft-archive', async () => {
		const update = vi.spyOn(ictTasksStore, 'updateOrThrow').mockResolvedValue(true);

		render(IctTaskLibraryPage, { props: { org, data: { orgId: 'org-1' }, importHref, settings: workspaceSettings } });

		await fireEvent.click(screen.getByRole('button', { name: /Perform tactical combat casualty care/ }));
		await fireEvent.click(screen.getByRole('button', { name: 'Archive Task' }));

		expect(await screen.findByText(/2 personnel completion records are tied to this task/)).toBeTruthy();

		await fireEvent.click(screen.getAllByRole('button', { name: 'Archive Task' }).at(-1)!);

		await waitFor(() => {
			expect(update).toHaveBeenCalledWith(
				'task-1',
				expect.objectContaining({
					archivedAt: expect.any(String)
				})
			);
		});
		expect(personnelIctCompletionsStore.items).toHaveLength(2);
	});

	it('shows archived tasks in a separate view and restores them back to active status', async () => {
		const update = vi.spyOn(ictTasksStore, 'updateOrThrow').mockResolvedValue(true);

		render(IctTaskLibraryPage, { props: { org, data: { orgId: 'org-1' }, importHref, settings: workspaceSettings } });

		await fireEvent.click(screen.getByRole('button', { name: 'Archived' }));
		await fireEvent.click(screen.getByRole('button', { name: /Archived task/ }));

		expect(screen.getByRole('button', { name: 'Restore Task' })).toBeTruthy();
		expect(screen.getByText('Apr 2, 2026')).toBeTruthy();

		await fireEvent.click(screen.getByRole('button', { name: 'Restore Task' }));

		await waitFor(() => {
			expect(update).toHaveBeenCalledWith(
				'task-archived',
				expect.objectContaining({
					archivedAt: null
				})
			);
		});
		expect(screen.getByRole('button', { name: 'Active' }).getAttribute('aria-pressed')).toBe('true');
	});
	it.each(['archive', 'restore'])(
		'tells the user a lost %s reply may have saved and does not report success',
		async (action) => {
			vi.stubGlobal(
				'fetch',
				vi.fn().mockResolvedValue(
					new Response(JSON.stringify({ message: CRITICAL_TASK_WRITE_UNCONFIRMED_MESSAGE }), {
						status: 503,
						headers: { 'Content-Type': 'application/json' }
					})
				)
			);
			const error = vi.spyOn(toastStore, 'error');
			render(IctTaskLibraryPage, { props: { org, data: { orgId: 'org-1' }, importHref, settings: workspaceSettings } });

			if (action === 'archive') {
				await fireEvent.click(screen.getByRole('button', { name: 'Archive Task' }));
				await fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Archive Task' }));
			} else {
				await fireEvent.click(screen.getByRole('button', { name: 'Archived' }));
				await fireEvent.click(screen.getByRole('button', { name: 'Restore Task' }));
			}

			await waitFor(() => expect(error).toHaveBeenCalledWith(CRITICAL_TASK_WRITE_UNCONFIRMED_MESSAGE));
			expect(ictTasksStore.items.find((task) => task.id === 'task-1')?.archivedAt).toBeNull();
			expect(ictTasksStore.items.find((task) => task.id === 'task-archived')?.archivedAt).not.toBeNull();
		}
	);
});
