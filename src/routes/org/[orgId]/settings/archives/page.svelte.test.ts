// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import type { SettingsArchivesSectionData } from '../settingsSectionTypes';

const { invalidateMock, toastError, toastSuccess, saveDownload } = vi.hoisted(() => ({
	invalidateMock: vi.fn(),
	toastError: vi.fn(),
	toastSuccess: vi.fn(),
	saveDownload: vi.fn()
}));

vi.mock('$app/navigation', () => ({ invalidate: invalidateMock }));
vi.mock('$app/state', () => ({ page: { params: { orgId: 'org-1' } } }));
vi.mock('$lib/stores/toast.svelte', () => ({
	toastStore: { success: toastSuccess, error: toastError }
}));
vi.mock('$lib/utils/downloadBlob', () => ({ downloadBlob: saveDownload }));

import Page from './+page.svelte';
import { endOrganizationLifetime } from '$lib/stores/core';

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	invalidateMock.mockReset();
	toastError.mockReset();
	toastSuccess.mockReset();
	saveDownload.mockReset();
});

const archivesSettings: SettingsArchivesSectionData = {
	rows: [
		{
			id: 'person-1',
			rank: 'SGT',
			firstName: 'Monica',
			lastName: 'Rivera',
			mos: '68W',
			groupName: 'Alpha',
			archivedAt: '2026-05-01T00:00:00.000Z',
			groupId: 'group-1',
			displayName: 'SGT Rivera, Monica',
			exportFileStem: 'rivera-monica'
		}
	],
	retention: { months: 12, purgeSummary: 'Records purge after 12 months.' },
	commands: { canRestore: true, canExport: true, canPermanentlyDelete: true }
};

function pageData(archivedPersonnel: SettingsArchivesSectionData, timeZone = 'UTC') {
	return { archivesSettings: { sections: { archivedPersonnel }, timeZone } } as never;
}

describe('Archived personnel permanent delete', () => {
	it('names the person to type and keeps Delete permanently disabled until the text matches exactly', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 200 })));
		render(Page, { props: { data: pageData(archivesSettings) } as never });

		await fireEvent.click(screen.getByRole('button', { name: 'Delete SGT Rivera, Monica' }));
		const dialog = within(await screen.findByRole('dialog', { name: 'Delete SGT Rivera, Monica?' }));
		const input = dialog.getByLabelText('Type SGT Rivera, Monica to confirm');
		const confirm = dialog.getByRole('button', { name: 'Delete permanently' }) as HTMLButtonElement;

		for (const typed of ['', 'SGT Rivera', 'sgt rivera, monica']) {
			await fireEvent.input(input, { target: { value: typed } });
			expect(input).toHaveAccessibleDescription('Keep typing. It has to match exactly.');
			expect(confirm.disabled).toBe(true);
		}
		await fireEvent.input(input, { target: { value: 'SGT Rivera, Monica' } });
		expect(input).not.toHaveAccessibleDescription();
		expect(dialog.queryByText('Keep typing. It has to match exactly.')).toBeNull();
		expect(confirm.disabled).toBe(false);
	});

	it('keeps the typed name when the delete is rejected', async () => {
		const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 500 }));
		vi.stubGlobal('fetch', fetchMock);
		render(Page, {
			props: { data: pageData(archivesSettings) } as never
		});

		await fireEvent.click(screen.getByRole('button', { name: 'Delete SGT Rivera, Monica' }));
		const confirmation = (await screen.findByLabelText('Type SGT Rivera, Monica to confirm')) as HTMLInputElement;
		await fireEvent.input(confirmation, { target: { value: 'SGT Rivera, Monica' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Delete permanently' }));

		await waitFor(() => expect(toastError).toHaveBeenCalledOnce());
		expect(fetchMock).toHaveBeenCalledWith('/org/org-1/api/personnel/permanent', {
			method: 'DELETE',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ id: 'person-1' })
		});
		expect((screen.getByLabelText('Type SGT Rivera, Monica to confirm') as HTMLInputElement).value).toBe(
			'SGT Rivera, Monica'
		);
		expect(invalidateMock).not.toHaveBeenCalled();
	});
});

describe('Archived personnel actions after leaving the Organization', () => {
	function heldFetch() {
		let respond!: (response: Response) => void;
		const reply = new Promise<Response>((resolve) => (respond = resolve));
		vi.stubGlobal(
			'fetch',
			vi.fn(() => reply)
		);
		render(Page, {
			props: { data: pageData(archivesSettings) } as never
		});
		return async (response: Response) => {
			respond(response);
			await reply;
			await tick();
		};
	}

	it('still downloads a requested export but reports no late export failure', async () => {
		const respondSaved = heldFetch();
		await fireEvent.click(screen.getByRole('button', { name: 'Export SGT Rivera, Monica' }));
		endOrganizationLifetime();
		await respondSaved(new Response('workbook', { status: 200 }));
		await waitFor(() => expect(saveDownload).toHaveBeenCalledWith(expect.anything(), 'rivera-monica-records.xlsx'));
		cleanup();

		const respondFailed = heldFetch();
		await fireEvent.click(screen.getByRole('button', { name: 'Export SGT Rivera, Monica' }));
		endOrganizationLifetime();
		await respondFailed(new Response(null, { status: 503 }));
		expect((screen.getByRole('button', { name: 'Export SGT Rivera, Monica' }) as HTMLButtonElement).disabled).toBe(
			false
		);

		expect(toastError).not.toHaveBeenCalled();
	});
});
