import { describe, expect, it } from 'vitest';
import { createDatedLaneSnapshot, createLaneSnapshot, createWorkspaceSnapshotKey } from './streamedWorkspace';

describe('Lane workspace snapshot helpers', () => {
	it('can create stable non-leaky resolved snapshot keys', () => {
		const first = createWorkspaceSnapshotKey([{ id: 'p1', firstName: 'John' }], { resolved: 'hash' });
		const second = createWorkspaceSnapshotKey([{ id: 'p1', firstName: 'John' }], { resolved: 'hash' });
		const changed = createWorkspaceSnapshotKey([{ id: 'p2', firstName: 'Jane' }], { resolved: 'hash' });

		expect(second).toBe(first);
		expect(changed).not.toBe(first);
		expect(first).toMatch(/^resolved:\d+:/);
		expect(first).not.toContain('John');
	});

	it('keys a snapshot by its rows', () => {
		const items = [{ id: 'p1', firstName: 'John' }];
		const snapshot = createLaneSnapshot(items);

		expect(snapshot.items).toBe(items);
		expect(createLaneSnapshot([{ id: 'p1', firstName: 'John' }]).snapshotKey).toBe(snapshot.snapshotKey);
		expect(createLaneSnapshot([{ id: 'p1', firstName: 'Jane' }]).snapshotKey).not.toBe(snapshot.snapshotKey);
	});

	it('keys a dated snapshot by its range as well as its rows', () => {
		const items = [{ id: 'av1' }];
		const may = createDatedLaneSnapshot(items, { rangeStart: '2026-05-01', rangeEnd: '2026-05-31' });
		const june = createDatedLaneSnapshot(items, { rangeStart: '2026-06-01', rangeEnd: '2026-06-30' });

		expect(may.range).toEqual({ rangeStart: '2026-05-01', rangeEnd: '2026-05-31' });
		expect(june.snapshotKey).not.toBe(may.snapshotKey);
	});
});
