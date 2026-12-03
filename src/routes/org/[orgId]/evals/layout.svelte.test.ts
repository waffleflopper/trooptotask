// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';

import Layout from './+layout.svelte';
import { ratingSchemeWorkspaceLane } from '$features/rating-scheme';

vi.mock('$app/state', () => ({
	page: { data: { shell: { org: { id: 'org-1', name: 'Alpha Company', urlSegment: 'alpha' } } } }
}));

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	Object.values(ratingSchemeWorkspaceLane).forEach((store) => store.unload());
});

const allowed = {
	laneKey: 'ratingScheme',
	data: { personnelLookup: [], ratingSchemeEntries: [] },
	hydration: { orgId: 'org-1', confirmedChangesByTab: {}, ratingSchemeEntries: { snapshotKey: 'allowed', items: [] } }
} as const;
const restricted = { laneKey: 'ratingScheme', access: 'restricted' } as const;
type Workspace = typeof allowed | typeof restricted;
const children = createRawSnippet(() => ({
	render: () => '<section data-testid="evals-child">Evaluation workspace</section>'
}));
function data(workspace: Workspace | Promise<Workspace>) {
	return { shell: { org: { id: 'org-1' } }, ratingScheme: { data: workspace } };
}

it('replaces the previous child with a denial and restores the allowed workspace after access returns', async () => {
	const view = render(Layout, { props: { children, data: data(allowed) } });
	await waitFor(() => expect(screen.getByTestId('evals-child')).toBeTruthy());
	expect(ratingSchemeWorkspaceLane.ratingSchemeEntries.orgId).toBe('org-1');
	let resolve!: (workspace: Workspace) => void;
	const pending = new Promise<Workspace>((done) => {
		resolve = done;
	});
	await view.rerender({ children, data: data(pending) });
	resolve(restricted);
	await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
	expect(screen.queryByTestId('evals-child')).toBeNull();
	expect(ratingSchemeWorkspaceLane.ratingSchemeEntries.orgId).toBe('');
	await view.rerender({ children, data: data(allowed) });
	await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
	expect(screen.getByTestId('evals-child')).toBeTruthy();
	expect(ratingSchemeWorkspaceLane.ratingSchemeEntries.orgId).toBe('org-1');
});

it('ignores an older allowed response after an immediate restriction replaces it', async () => {
	let resolve!: (workspace: Workspace) => void;
	const pending = new Promise<Workspace>((done) => {
		resolve = done;
	});
	const view = render(Layout, { props: { children, data: data(pending) } });
	await view.rerender({ children, data: data(restricted) });
	await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
	resolve(allowed);
	await pending;
	expect(ratingSchemeWorkspaceLane.ratingSchemeEntries.orgId).toBe('');
	expect(screen.queryByTestId('evals-child')).toBeNull();
});

it('replaces the evaluation workspace with a load error and a working retry when the streamed source rejects', async () => {
	const reload = vi.fn();
	vi.stubGlobal('location', { ...window.location, reload });
	vi.spyOn(console, 'error').mockImplementation(() => {});
	const rejected = Promise.reject(new Error('rating_scheme_entries failed'));
	rejected.catch(() => {});

	render(Layout, { props: { children, data: data(rejected as Promise<Workspace>) } });

	const alert = await screen.findByRole('alert');
	expect(alert.textContent).toContain('Unable to load Evals');
	expect(screen.queryByTestId('evals-child')).toBeNull();

	await fireEvent.click(screen.getByRole('button', { name: 'Retry Evals' }));
	expect(reload).toHaveBeenCalledTimes(1);
	vi.unstubAllGlobals();
});
