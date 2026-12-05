// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PersonnelArchivedArtifact } from '../contracts';
import { jsonResponse, makeFollowUp, makeLeaderNote } from '../logFixtures.testHelper';
import PersonnelArchivedPageView from './PersonnelArchivedPageView.svelte';

vi.mock('$app/navigation', () => ({ invalidate: vi.fn().mockResolvedValue(undefined) }));

const records: PersonnelArchivedArtifact[] = [
	{
		kind: 'follow-up',
		...makeFollowUp({
			id: 'f1',
			title: 'Dental readiness',
			status: 'archived',
			archivedAt: '2026-10-14T12:00:00.000Z',
			archivedBy: 'SFC Diaz'
		})
	},
	{
		kind: 'note',
		...makeLeaderNote({ id: 'n1', text: 'Late to formation', archivedAt: '2026-10-16T12:00:00.000Z' })
	},
	{
		kind: 'document',
		id: 'd1',
		personnelId: 'person-1',
		title: 'Profile',
		fileName: 'profile.pdf',
		fileSizeBytes: 2048,
		contentType: 'application/pdf',
		uploadedBy: '1SG Ramos',
		createdAt: '2026-10-01T12:00:00.000Z',
		archivedAt: '2026-10-17T12:00:00.000Z'
	}
];

function renderArchived(archived: Promise<PersonnelArchivedArtifact[]> = Promise.resolve(records)) {
	return render(PersonnelArchivedPageView, { props: { orgId: 'org-1', personnelId: 'person-1', data: { archived } } });
}

function stubFetch(respond: (url: string, init: RequestInit | undefined) => Response) {
	const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => respond(String(input), init));
	vi.stubGlobal('fetch', fetchMock);
	return fetchMock;
}

const rowFor = (title: string | RegExp) => screen.getByText(title).closest('li') as HTMLElement;

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe('PersonnelArchivedPageView', () => {
	it('deletes only after the confirmation and says the stored file is still to be removed', async () => {
		const fetchMock = stubFetch(() => jsonResponse({ fileCleanup: 'pending' }));
		renderArchived();
		await screen.findByText('3 archived items');

		await fireEvent.click(within(rowFor('Profile')).getByRole('button', { name: 'Delete' }));
		expect(fetchMock).not.toHaveBeenCalled();

		const dialog = await screen.findByRole('alertdialog');
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));

		await screen.findByText('2 archived items');
		expect(fetchMock.mock.calls[0][1]?.method).toBe('DELETE');
		const notice = screen.getByRole('status');
		expect(notice.textContent).toContain('Profile');
		expect(notice.textContent).toContain('will be removed');
	});
});
