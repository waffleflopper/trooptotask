import { describe, it, expect, vi, beforeEach } from 'vitest';
import { statusTypesStore } from './statusTypes.svelte';
import type { StatusType } from '$features/calendar/contracts';

const mockTypes: StatusType[] = [
	{
		id: '1',
		name: 'Leave',
		color: '#22c55e',
		textColor: '#ffffff',
		shortLabel: null,
		rosterEffect: 'A',
		sortOrder: 0,
		archivedAt: null
	},
	{
		id: '2',
		name: 'TDY',
		color: '#3b82f6',
		textColor: '#ffffff',
		shortLabel: null,
		rosterEffect: 'A',
		sortOrder: 1,
		archivedAt: null
	}
];

function stubArchive(archivedAt: string | null) {
	const fetchMock = vi.fn().mockResolvedValue(Response.json({ archivedAt }));
	vi.stubGlobal('fetch', fetchMock);
	return fetchMock;
}

describe('statusTypesStore', () => {
	beforeEach(() => {
		vi.restoreAllMocks();
		statusTypesStore.load(structuredClone(mockTypes), 'org-1');
	});

	describe('archiving', () => {
		it('sends the id and the direction to the archive route, and clears archivedAt on restore', async () => {
			const fetchMock = stubArchive('2030-03-04T05:06:07Z');
			await statusTypesStore.setArchived('1', true);
			fetchMock.mockResolvedValueOnce(Response.json({ archivedAt: null }));

			await statusTypesStore.setArchived('1', false);

			expect(fetchMock.mock.calls.map(([url, init]) => [url, init.method, init.body])).toEqual([
				['/org/org-1/api/status-types/archive', 'PUT', JSON.stringify({ id: '1', archived: true })],
				['/org/org-1/api/status-types/archive', 'PUT', JSON.stringify({ id: '1', archived: false })]
			]);
			expect(statusTypesStore.getById('1')?.archivedAt).toBeNull();
			expect(statusTypesStore.active.map((type) => type.id)).toContain('1');
		});
	});
});
