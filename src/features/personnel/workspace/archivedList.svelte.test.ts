import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invalidate } from '$app/navigation';
import type { PersonnelArchivedArtifact } from '../contracts';
import { jsonResponse, makeFollowUp, makeLeaderNote, recordingFetch } from '../logFixtures.test-support';
import { ArchivedList } from './archivedList.svelte';

vi.mock('$app/navigation', () => ({ invalidate: vi.fn().mockResolvedValue(undefined) }));

const followUp: PersonnelArchivedArtifact = {
	kind: 'follow-up',
	...makeFollowUp({ id: 'f1', status: 'archived', archivedAt: '2026-10-14T12:00:00.000Z' })
};
const note: PersonnelArchivedArtifact = {
	kind: 'note',
	...makeLeaderNote({ id: 'n1', archivedAt: '2026-10-15T12:00:00.000Z' })
};
const document: PersonnelArchivedArtifact = {
	kind: 'document',
	id: 'd1',
	personnelId: 'person-1',
	title: 'Profile',
	fileName: 'profile.pdf',
	fileSizeBytes: 2048,
	contentType: 'application/pdf',
	uploadedBy: '1SG Ramos',
	createdAt: '2026-10-01T12:00:00.000Z',
	archivedAt: '2026-10-16T12:00:00.000Z'
};

function listWith(respond: Parameters<typeof recordingFetch>[0]) {
	const api = recordingFetch(respond);
	const list = new ArchivedList([followUp, note, document], {
		orgId: 'org-1',
		personnelId: 'person-1',
		fetch: api.fetch
	});
	return { list, requests: api.requests };
}

describe('ArchivedList', () => {
	beforeEach(() => {
		vi.mocked(invalidate).mockClear();
	});

	it('restores a record through its own endpoint and drops it from the list', async () => {
		const { list, requests } = listWith(() => jsonResponse({}));

		await list.restore(note);

		expect(requests).toEqual([
			{ url: '/org/org-1/api/personnel/person-1/leader-notes/n1', method: 'PATCH', body: { action: 'restore' } }
		]);
		expect(list.records.map((record) => record.id)).toEqual(['f1', 'd1']);
		expect(invalidate).toHaveBeenCalledWith('app:personnel-detail-counts');
	});

	it('deletes a record and tells the user when its file is removed later', async () => {
		const { list, requests } = listWith(() => jsonResponse({ fileCleanup: 'pending' }));

		const error = await list.remove(document);

		expect(error).toBeNull();
		expect(requests[0]).toMatchObject({ url: '/org/org-1/api/personnel/person-1/documents/d1', method: 'DELETE' });
		expect(list.records.map((record) => record.id)).toEqual(['f1', 'n1']);
		expect(list.notice).toContain('Profile');
		expect(list.notice).toContain('will be removed');
	});
});
