import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invalidate } from '$app/navigation';
import { jsonResponse, makeLeaderNote, recordingFetch } from '../logFixtures.test-support';
import { LeaderNoteList } from './leaderNoteList.svelte';

vi.mock('$app/navigation', () => ({ invalidate: vi.fn().mockResolvedValue(undefined) }));

function noteOn(day: number, overrides: Parameters<typeof makeLeaderNote>[0] = {}) {
	const stamp = `2026-10-${String(day).padStart(2, '0')}T12:00:00.000Z`;
	return makeLeaderNote({ id: `note-${day}`, text: `Note from the ${day}th`, createdAt: stamp, ...overrides });
}

function listWith(notes: ReturnType<typeof noteOn>[], total: number, respond: Parameters<typeof recordingFetch>[0]) {
	const api = recordingFetch(respond);
	const list = new LeaderNoteList({ notes, total }, { orgId: 'org-1', personnelId: 'person-1', fetch: api.fetch });
	return { list, requests: api.requests };
}

describe('LeaderNoteList', () => {
	beforeEach(() => {
		vi.mocked(invalidate).mockClear();
	});

	it('asks for the page before the oldest loaded note and appends it', async () => {
		const { list, requests } = listWith([noteOn(15), noteOn(14)], 4, () => jsonResponse([noteOn(13), noteOn(12)]));

		await list.loadOlder();

		const requested = new URL(requests[0].url, 'http://localhost');
		expect(requested.pathname).toBe('/org/org-1/api/personnel/person-1/leader-notes');
		expect(requested.searchParams.get('beforeCreatedAt')).toBe('2026-10-14T12:00:00.000Z');
		expect(requested.searchParams.get('beforeId')).toBe('note-14');
		const limit = Number(requested.searchParams.get('limit'));
		expect(limit).toBeGreaterThan(0);
		expect(limit).toBeLessThanOrEqual(50);
		expect(list.rows.map((note) => note.id)).toEqual(['note-15', 'note-14', 'note-13', 'note-12']);
		expect(list.olderRemaining).toBe(0);
	});
});
