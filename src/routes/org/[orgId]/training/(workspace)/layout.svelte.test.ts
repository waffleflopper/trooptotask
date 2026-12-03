// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';

import { trainingTypesStore, trainingWorkspaceLane } from '$features/training';
import type { TrainingWorkspaceResult } from '$features/training/contracts';
import Layout from './+layout.svelte';

vi.mock('$app/state', () => ({
	page: { data: { shell: { org: { id: 'org-1', name: 'Alpha Company', urlSegment: 'alpha' } } } }
}));

afterEach(() => {
	cleanup();
	Object.values(trainingWorkspaceLane).forEach((store) => store.unload());
	vi.restoreAllMocks();
});

function emptyWorkspace(orgId: string): TrainingWorkspaceResult {
	const data = {
		personnel: [],
		groups: [],
		trainingTypes: [],
		trainingViews: [],
		personnelTrainings: [],
		pinnedGroups: []
	};
	return {
		laneKey: 'training',
		data,
		hydration: {
			orgId,
			confirmedChangesByTab: {},
			personnel: { snapshotKey: 'personnel', items: [] },
			groups: { snapshotKey: 'groups', items: [] },
			trainingTypes: { snapshotKey: 'types', items: [] },
			trainingViews: { snapshotKey: 'views', items: [] },
			personnelTrainings: { snapshotKey: 'trainings', items: [] },
			pinnedGroups: { snapshotKey: 'pinned', items: [] }
		}
	} as unknown as TrainingWorkspaceResult;
}

it('shows a streamed Training denial without hydrating or rendering the workspace', async () => {
	trainingTypesStore.load([], 'org-1');
	const children = createRawSnippet(() => ({ render: () => '<section>Training child</section>' }));
	render(Layout, {
		props: {
			children,
			data: {
				shell: { org: { id: 'org-1' } },
				training: { data: Promise.resolve({ laneKey: 'training', access: 'restricted' } as const) }
			}
		}
	});

	await waitFor(() => expect(screen.getByRole('heading', { name: 'Access Restricted' })).toBeTruthy());
	expect(screen.getByRole('alert').textContent).toContain('Training View');
	expect(screen.queryByText('Training child')).toBeNull();
	expect(trainingTypesStore.orgId).toBe('');
});

it('replaces the workspace with a load error and a working retry when the streamed Training lane rejects', async () => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
	const reload = vi.fn();
	vi.stubGlobal('location', { ...window.location, reload });
	const children = createRawSnippet(() => ({ render: () => '<section>Training child</section>' }));
	const rejected = Promise.reject(new Error('personnel_trainings failed'));
	rejected.catch(() => {});

	render(Layout, {
		props: { children, data: { shell: { org: { id: 'org-1' } }, training: { data: rejected } } }
	});

	const alert = await screen.findByRole('alert');
	expect(alert.textContent).toContain('Unable to load Training');
	expect(screen.queryByText('Training child')).toBeNull();

	await fireEvent.click(screen.getByRole('button', { name: 'Retry Training' }));
	expect(reload).toHaveBeenCalledTimes(1);
	vi.unstubAllGlobals();
});

it('keeps the workspace on screen and reports the failure when a refresh rejects', async () => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
	const children = createRawSnippet(() => ({ render: () => '<input aria-label="Unsaved notes" />' }));
	const shell = { org: { id: 'org-1' } };
	const view = render(Layout, {
		props: { children, data: { shell, training: { data: Promise.resolve(emptyWorkspace('org-1')) } } }
	});
	await waitFor(() => expect(trainingTypesStore.orgId).toBe('org-1'));
	await fireEvent.input(screen.getByLabelText('Unsaved notes'), { target: { value: 'Keep this draft' } });
	const rejected = Promise.reject(new Error('personnel_trainings failed'));
	rejected.catch(() => {});

	await view.rerender({ children, data: { shell, training: { data: rejected } } });

	expect((await screen.findByRole('alert')).textContent).toContain('could not be refreshed');
	expect((screen.getByLabelText('Unsaved notes') as HTMLInputElement).value).toBe('Keep this draft');
});
