// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { type ComponentProps } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Page from './+page.svelte';

const downloads = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock('$lib/utils/downloadBlob', () => ({ downloadBlob: downloads.save }));
const navigation = vi.hoisted(() => ({ invalidate: vi.fn(() => Promise.resolve()) }));
vi.mock('$app/navigation', () => ({ invalidate: navigation.invalidate }));

type PageData = ComponentProps<typeof Page>['data'];
type Settings = PageData['exportsSettings'];
type LastExport = PageData['lastExport'];

const COUNTS = { activePersonnel: 22, trainingRecords: 912 };

function data(orgId: string, settings: Partial<Settings> = {}, lastExport: LastExport = null) {
	return {
		orgId,
		orgName: 'C Co',
		orgUrlSegment: orgId,
		exportsSettings: { scopeCounts: Promise.resolve(COUNTS), disabledFeatures: [], ...settings },
		lastExport
	} as PageData;
}

function mount(orgId = 'organization-a', settings: Partial<Settings> = {}, lastExport: LastExport = null) {
	return render(Page, { data: data(orgId, settings, lastExport), form: null, params: { orgId: 'slug-a' } });
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason: Error) => void;
	const promise = new Promise<T>((done, fail) => {
		resolve = done;
		reject = fail;
	});
	return { promise, resolve, reject };
}

function idle() {
	for (const name of ['Export JSON', 'Export Excel']) {
		expect(screen.getByRole('button', { name }).hasAttribute('aria-disabled')).toBe(false);
	}
}

function noFeedback() {
	expect(screen.queryByRole('alert')).toBeNull();
	expect(screen.getByRole('status').textContent).not.toMatch(/downloaded|failed|unavailable/);
}

function success(filename?: string) {
	return new Response('organization-a artifact', {
		status: 200,
		headers: filename ? { 'Content-Disposition': `attachment; filename="${filename}"` } : undefined
	});
}

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
	vi.useRealTimers();
});

describe('Organization export target lifetime', () => {
	it.each([
		['JSON', 'export', 'organization-a.json', 'organization-a.json'],
		['Excel', 'export-excel', undefined, 'org-export-organization-a.xlsx']
	] as const)(
		'keeps the %s button busy until the requested artifact downloads',
		async (label, endpoint, header, filename) => {
			const pending = deferred<Response>();
			const request = vi.fn(() => pending.promise);
			vi.stubGlobal('fetch', request);
			mount();
			await fireEvent.click(screen.getByRole('button', { name: `Export ${label}` }));
			expect(request).toHaveBeenCalledWith(`/org/organization-a/api/${endpoint}`, { method: 'POST' });
			expect(screen.getByRole('button', { name: `Generating ${label} export…` }).getAttribute('aria-disabled')).toBe(
				'true'
			);
			expect(screen.getByRole('status').textContent).toBe(`Generating ${label} export...`);
			expect(downloads.save).not.toHaveBeenCalled();
			pending.resolve(success(header));
			await waitFor(() => expect(downloads.save).toHaveBeenCalledWith(expect.any(Blob), filename));
			expect(screen.getByRole('status').textContent).toBe(`${label} export downloaded.`);
			idle();
		}
	);

	it('lets held A download finish while B keeps its own pending export and feedback', async () => {
		const a = deferred<Response>();
		const b = deferred<Response>();
		vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise));
		const view = mount();
		await fireEvent.click(screen.getByRole('button', { name: 'Export JSON' }));
		await view.rerender({ data: data('organization-b') });
		idle();
		noFeedback();
		await fireEvent.click(screen.getByRole('button', { name: 'Export Excel' }));
		a.resolve(success('requested-a.json'));
		await waitFor(() => expect(downloads.save).toHaveBeenCalledWith(expect.any(Blob), 'requested-a.json'));
		expect(await downloads.save.mock.calls[0][0].text()).toBe('organization-a artifact');
		expect(screen.getByRole('button', { name: 'Generating Excel export…' }).getAttribute('aria-disabled')).toBe('true');
		noFeedback();
		b.resolve(new Response('organization-b artifact', { status: 200 }));
		await waitFor(() =>
			expect(downloads.save).toHaveBeenCalledWith(expect.any(Blob), 'org-export-organization-b.xlsx')
		);
		expect(await downloads.save.mock.calls[1][0].text()).toBe('organization-b artifact');
		idle();
		expect(screen.getByRole('status').textContent).toBe('Excel export downloaded.');
	});
});
