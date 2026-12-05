// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/svelte';
import PersonSearchPalette from './PersonSearchPalette.svelte';
import { go, goto, resetHistory } from '../personSearchHistory.test-support.svelte';
import type { PersonSearchEntry } from '$features/personnel/contracts';

vi.mock('$app/state', async () => ({
	page: (await import('../personSearchHistory.test-support.svelte')).page
}));
vi.mock('$app/navigation', async () => {
	const history = await import('../personSearchHistory.test-support.svelte');
	return { goto: history.goto };
});

function person(id: string, rank: string, lastName: string, firstName: string, groupName: string | null = 'Alpha') {
	return { id, slug: `${lastName}-${firstName}`.toLowerCase(), rank, firstName, lastName, groupName };
}

const roster: PersonSearchEntry[] = [
	person('p1', 'SGT', 'Smith', 'John'),
	person('p2', 'SPC', 'Smith', 'Jane', 'Bravo'),
	person('p3', 'SSG', 'Adams', 'Casey', null)
];

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((res) => (resolve = res));
	return { promise, resolve };
}

function indexResponse(people: PersonSearchEntry[], ok = true) {
	return { ok, json: async () => ({ people }) } as Response;
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
	fetchMock = vi.fn(async () => indexResponse(roster));
	vi.stubGlobal('fetch', fetchMock);
	vi.spyOn(history, 'back').mockImplementation(() => go(-1));
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	resetHistory();
});

function renderPalette(props: { orgId?: string; orgUrlSegment?: string } = {}) {
	return render(PersonSearchPalette, { props: { orgId: 'org-1', orgUrlSegment: 'alpha', ...props } });
}

async function openPalette() {
	await act(() => goto('/', { shallow: true, state: { personSearch: true } }));
}

function settle() {
	return act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
}

describe('person search palette', () => {
	it('drops a response that arrives after the Organization changed', async () => {
		const oldOrg = deferred<Response>();
		const newOrg = deferred<Response>();
		fetchMock.mockReturnValueOnce(oldOrg.promise).mockReturnValueOnce(newOrg.promise);
		const view = renderPalette();
		await openPalette();
		await screen.findByTestId('person-search-loading');

		await view.rerender({ orgId: 'org-2', orgUrlSegment: 'bravo' });
		await act(() => newOrg.resolve(indexResponse([person('new', 'CPT', 'Current', 'Cal')])));
		await screen.findByRole('option', { name: /CPT Current, Cal/ });
		await act(() => oldOrg.resolve(indexResponse([person('old', 'COL', 'Retired', 'Rita')])));
		await settle();

		expect(screen.getByRole('option', { name: /CPT Current, Cal/ })).toBeVisible();
		expect(screen.queryByRole('option', { name: /Retired/ })).toBeNull();
		expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/org/alpha/api/personnel', '/org/bravo/api/personnel']);
	});

	it('does not show the previous Organization people while the next ones load', async () => {
		const view = renderPalette();
		await openPalette();
		await screen.findByRole('option', { name: /SGT Smith, John/ });

		const next = deferred<Response>();
		fetchMock.mockReturnValueOnce(next.promise);
		await view.rerender({ orgId: 'org-2', orgUrlSegment: 'bravo' });

		expect(await screen.findByTestId('person-search-loading')).toBeInTheDocument();
		expect(screen.queryByRole('option', { name: /Smith/ })).toBeNull();
	});
});
