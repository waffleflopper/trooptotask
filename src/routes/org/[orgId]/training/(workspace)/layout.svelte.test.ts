// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';

import { trainingTypesStore, trainingWorkspaceLane } from '$features/training';
import Layout from './+layout.svelte';

vi.mock('$app/state', () => ({
	page: { data: { shell: { org: { id: 'org-1', name: 'Alpha Company', urlSegment: 'alpha' } } } }
}));

afterEach(() => {
	cleanup();
	Object.values(trainingWorkspaceLane).forEach((store) => store.unload());
	vi.restoreAllMocks();
});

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
