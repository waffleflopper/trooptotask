// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';

const { page } = vi.hoisted(() => ({
	page: {
		data: { shell: { org: { id: 'org-1', name: 'Alpha Company', urlSegment: 'alpha' } } } as {
			ownsWorkspaceLoading?: boolean;
			shell?: unknown;
		}
	}
}));

vi.mock('$app/state', () => ({ page }));

import Layout from './+layout.svelte';

afterEach(() => {
	cleanup();
	page.data = { shell: { org: { id: 'org-1', name: 'Alpha Company', urlSegment: 'alpha' } } };
	vi.unstubAllGlobals();
});

it('settles a revoked Calendar grant and removes the previous child workspace', async () => {
	let resolveWorkspace!: (workspace: { laneKey: 'calendar'; access: 'restricted' }) => void;
	const workspace = new Promise<{ laneKey: 'calendar'; access: 'restricted' }>((resolve) => {
		resolveWorkspace = resolve;
	});
	const children = createRawSnippet(() => ({
		render: () => '<section data-testid="calendar-child">Previous Calendar workspace</section>'
	}));

	render(Layout, {
		props: {
			children,
			data: {
				shell: { org: { id: 'org-1' } },
				calendar: { data: workspace }
			}
		}
	});

	expect(screen.queryByTestId('calendar-child')).toBeNull();
	const loading = screen.getByRole('status');
	expect(loading.textContent).toContain('Loading Calendar data');
	expect(loading.hasAttribute('aria-busy')).toBe(false);
	resolveWorkspace({ laneKey: 'calendar', access: 'restricted' });

	await waitFor(() => expect(screen.getByRole('heading', { name: 'Access Restricted' })).toBeTruthy());
	expect(screen.queryByTestId('calendar-child')).toBeNull();
	expect(screen.queryByRole('status')).toBeNull();
});
