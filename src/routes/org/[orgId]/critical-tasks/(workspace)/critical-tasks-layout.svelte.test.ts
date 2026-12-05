// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Layout from './+layout.svelte';
import LayoutWithSettings from './criticalTasksLayout.test.svelte';

const navigation = vi.hoisted(() => ({
	afterNavigateCallbacks: [] as Array<() => void>,
	invalidate: vi.fn()
}));
vi.mock('$app/navigation', async (importOriginal) => ({
	...(await importOriginal<typeof import('$app/navigation')>()),
	afterNavigate: (callback: () => void) => navigation.afterNavigateCallbacks.push(callback),
	invalidate: navigation.invalidate
}));
import type { CriticalTasksWorkspaceResult } from '$features/critical-tasks/contracts';
import { criticalTasksWorkspaceLane, personnelIctCompletionsStore } from '$features/critical-tasks';

vi.mock('$app/state', () => ({
	page: { route: { id: null }, data: { shell: { org: { id: 'org-1', name: 'Alpha Company', urlSegment: 'alpha' } } } }
}));

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((res) => {
		resolve = res;
	});
	return { promise, resolve };
}

const shell = (orgId: string) => ({ org: { id: orgId } });
const loadingSkeleton = () => screen.queryByRole('status', { name: 'Loading Critical Tasks' });

function createWorkspace(): CriticalTasksWorkspaceResult {
	return {
		laneKey: 'critical-tasks',
		data: {
			settings: {
				defaultExpirationMonths: 18,
				expiringSoonWarningDays: 45
			},
			personnel: [],
			groups: [],
			pinnedGroups: [],
			ictTasks: [],
			personnelIctCompletions: []
		},
		hydration: {
			orgId: 'org-1',
			confirmedChangesByTab: {},
			personnel: { snapshotKey: 'personnel:empty', items: [] },
			groups: { snapshotKey: 'groups:empty', items: [] },
			pinnedGroups: { snapshotKey: 'pins:empty', items: [] },
			ictTasks: { snapshotKey: 'ict-tasks:empty', items: [] },
			personnelIctCompletions: { snapshotKey: 'completions:empty', items: [] }
		}
	};
}

describe('critical tasks layout client hydration', () => {
	afterEach(() => {
		cleanup();
		Object.values(criticalTasksWorkspaceLane).forEach((store) => store.unload());
		vi.unstubAllGlobals();
		navigation.afterNavigateCallbacks.length = 0;
		navigation.invalidate.mockClear();
	});

	it('shows a streamed denial instead of failing hydration', async () => {
		personnelIctCompletionsStore.load(
			[
				{
					id: 'previous-completion',
					personnelId: 'p1',
					ictTaskId: 'task-1',
					completedAt: '2026-09-29',
					validationMethod: 'Demonstration',
					validatedBy: null,
					notes: null,
					loggedBy: null,
					createdAt: '2026-09-29T12:00:00Z'
				}
			],
			'org-1'
		);
		const errors: unknown[] = [];
		const onError = (event: ErrorEvent) => errors.push(event.error);
		window.addEventListener('error', onError);
		const children = createRawSnippet(() => ({ render: () => '<section>Critical Tasks child</section>' }));
		render(Layout, {
			props: {
				children,
				data: {
					shell: shell('org-1'),
					criticalTasks: { data: Promise.resolve({ laneKey: 'critical-tasks', access: 'restricted' } as const) }
				}
			}
		});

		await waitFor(() => expect(screen.getByRole('heading', { name: 'Access Restricted' })).toBeTruthy());
		expect(screen.queryByText('Critical Tasks child')).toBeNull();
		expect(personnelIctCompletionsStore.items).toEqual([]);
		expect(errors).toEqual([]);
		window.removeEventListener('error', onError);
	});

	it.each(['response', 'body'] as const)(
		'stops an import during %s delivery before the next workspace resolves',
		async (stage) => {
			const children = createRawSnippet(() => ({ render: () => '<section>Critical Tasks child</section>' }));
			const { rerender } = render(Layout, {
				props: { children, data: { shell: shell('org-1'), criticalTasks: { data: createWorkspace() } } }
			});
			await waitFor(() => expect(screen.getByText('Critical Tasks child')).toBeTruthy());
			const response = deferred<Response>();
			const body = deferred<unknown>();
			const json = vi.fn(() => body.promise);
			const fetchMock = vi.fn(() =>
				stage === 'response' ? response.promise : Promise.resolve({ ok: true, status: 200, json })
			);
			vi.stubGlobal('fetch', fetchMock);
			const pendingImport = personnelIctCompletionsStore.importChunk([
				{ personnelId: 'old-person', ictTaskId: 'old-task', completedAt: '2026-09-29' }
			]);
			if (stage === 'body') await vi.waitFor(() => expect(json).toHaveBeenCalledOnce());
			const nextWorkspace = deferred<CriticalTasksWorkspaceResult>();
			await rerender({ children, data: { shell: shell('org-2'), criticalTasks: { data: nextWorkspace.promise } } });
			expect(loadingSkeleton()).toBeTruthy();
			const oldResult = {
				results: [
					{
						kind: 'added',
						record: {
							id: 'old-import-result',
							personnelId: 'old-person',
							ictTaskId: 'old-task',
							completedAt: '2026-09-29',
							validationMethod: 'Demonstration',
							validatedBy: null,
							notes: 'Old workspace',
							loggedBy: null,
							createdAt: '2026-09-29T12:00:00Z'
						}
					}
				]
			};
			response.resolve({ ok: true, json: async () => oldResult } as Response);
			body.resolve(oldResult);
			await expect(pendingImport).rejects.toThrow('Critical Tasks workspace changed during import');
			expect(personnelIctCompletionsStore.items).toEqual([]);
			expect(fetchMock).toHaveBeenCalledTimes(1);
			expect(loadingSkeleton()).toBeTruthy();
		}
	);

	const draftChild = () => createRawSnippet(() => ({ render: () => '<input aria-label="Unsaved notes" />' }));
	const draft = () => screen.getByLabelText('Unsaved notes') as HTMLInputElement;

	async function typedDraft() {
		const workspace = createWorkspace();
		const children = draftChild();
		const view = render(LayoutWithSettings, {
			props: { children, data: { shell: shell('org-1'), criticalTasks: { data: Promise.resolve(workspace) } } }
		});
		await waitFor(() => expect(draft()).toBeTruthy());
		await fireEvent.input(draft(), { target: { value: 'Keep this draft' } });
		return { children, workspace, ...view };
	}

	it('removes the workspace at once when the Organization changes, and ignores its late refresh', async () => {
		const { children, rerender } = await typedDraft();
		const lateRefresh = deferred<CriticalTasksWorkspaceResult>();
		await rerender({ children, data: { shell: shell('org-1'), criticalTasks: { data: lateRefresh.promise } } });
		const next = deferred<CriticalTasksWorkspaceResult>();
		await rerender({ children, data: { shell: shell('org-2'), criticalTasks: { data: next.promise } } });
		expect(screen.queryByLabelText('Unsaved notes')).toBeNull();
		expect(loadingSkeleton()).toBeTruthy();

		lateRefresh.resolve(createWorkspace());
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(screen.queryByLabelText('Unsaved notes')).toBeNull();
		expect(loadingSkeleton()).toBeTruthy();
	});

	it('replaces the workspace when a refresh comes back access restricted', async () => {
		const { children, rerender } = await typedDraft();
		await rerender({
			children,
			data: {
				shell: shell('org-1'),
				criticalTasks: { data: Promise.resolve({ laneKey: 'critical-tasks', access: 'restricted' } as const) }
			}
		});
		await waitFor(() => expect(screen.getByRole('heading', { name: 'Access Restricted' })).toBeTruthy());
		expect(screen.queryByLabelText('Unsaved notes')).toBeNull();
	});
});
