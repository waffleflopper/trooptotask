import { describe, it, expect, vi } from 'vitest';
import { dailyAssignmentsStore } from './dailyAssignments.svelte';

function mockFetch(response: unknown, status = 200) {
	return vi.fn().mockResolvedValue({
		ok: status >= 200 && status < 300,
		status,
		json: () => Promise.resolve(response),
		text: () => Promise.resolve(typeof response === 'string' ? response : JSON.stringify(response))
	});
}

describe('regression: delete type then add type flow', () => {
	it('should show new type after deleting old type and adding new one', async () => {
		vi.restoreAllMocks();

		const typeA = {
			id: 'type-a',
			name: 'Old Type',
			shortName: 'OT',
			assignTo: 'personnel' as const,
			color: '#000',
			poolRules: null,
			weekendMode: 'same' as const,
			excusals: [],
			showOnCalendar: false,
			sortOrder: 0
		};
		dailyAssignmentsStore.load([typeA], [], 'org-1');
		expect(dailyAssignmentsStore.types).toEqual([typeA]);

		vi.stubGlobal('fetch', mockFetch(typeA));
		const deleteResult = await dailyAssignmentsStore.removeType('type-a');
		expect(deleteResult).toBe('deleted');
		expect(dailyAssignmentsStore.types).toEqual([]);

		const typeB = {
			id: 'type-b',
			name: 'New Type',
			shortName: 'NT',
			assignTo: 'personnel' as const,
			color: '#fff',
			poolRules: null,
			weekendMode: 'same' as const,
			excusals: [],
			showOnCalendar: false,
			sortOrder: 0
		};
		vi.stubGlobal('fetch', mockFetch(typeB));
		const addResult = await dailyAssignmentsStore.addType({
			name: 'New Type',
			shortName: 'NT',
			assignTo: 'personnel',
			color: '#fff',
			poolRules: null,
			weekendMode: 'same' as const,
			excusals: [],
			showOnCalendar: false,
			sortOrder: 0
		});
		expect(addResult).toEqual(typeB);

		expect(dailyAssignmentsStore.types).toEqual([typeB]);
		expect(dailyAssignmentsStore.types).not.toContainEqual(typeA);
	});
});
