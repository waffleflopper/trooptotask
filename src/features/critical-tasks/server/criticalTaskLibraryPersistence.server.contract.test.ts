import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { disposableSupabase, must, type DisposableSupabase } from '$lib/access/test-support/disposableSupabase.server';
import { createSupabaseCriticalTaskLibraryPersistence } from './criticalTaskLibraryPersistence.server';

let db: DisposableSupabase;

beforeAll(() => {
	db = disposableSupabase();
});

async function libraryOrganization() {
	const orgId = await db.createOrganization();
	const configurer = await db.signInMember(orgId, { lane: 'criticalTasks', level: 'configure' });
	const viewer = await db.signInMember(orgId, { lane: 'criticalTasks', level: 'view' });

	async function seed(rows: Array<{ sort_order: number; archived_at?: string | null }>) {
		return must(
			db.service
				.from('ict_tasks')
				.insert(rows.map((row) => ({ ...row, organization_id: orgId, task_code: `T-${randomUUID()}`, title: 'Task' })))
				.select('id')
		).then((saved) => saved.map(({ id }) => id));
	}
	async function sortOrders(ids: string[]) {
		const rows = await must(db.service.from('ict_tasks').select('id, sort_order').in('id', ids));
		return ids.map((id) => rows.find((row) => row.id === id)?.sort_order);
	}

	return {
		orgId,
		seed,
		sortOrders,
		library: createSupabaseCriticalTaskLibraryPersistence(configurer, orgId),
		viewerLibrary: createSupabaseCriticalTaskLibraryPersistence(viewer, orgId)
	};
}

describe('Critical Tasks library order in Postgres', () => {
	it('swaps the sort order of tasks that still hold the order the caller read, and answers the saved tasks', async () => {
		const org = await libraryOrganization();
		const [first, second, third] = await org.seed([{ sort_order: 1 }, { sort_order: 2 }, { sort_order: 3 }]);

		const saved = await org.library.reorder([
			{ id: first, expectedSortOrder: 1, sortOrder: 2 },
			{ id: second, expectedSortOrder: 2, sortOrder: 1 },
			{ id: third, expectedSortOrder: 3, sortOrder: 3 }
		]);

		expect(new Map(saved.map((task) => [task.id, task.sortOrder]))).toEqual(
			new Map([
				[first, 2],
				[second, 1],
				[third, 3]
			])
		);
		expect(await org.sortOrders([first, second, third])).toEqual([2, 1, 3]);
	});

	it('answers 409 for a task whose order changed since it was read, and saves none of the changes', async () => {
		const org = await libraryOrganization();
		const [first, second] = await org.seed([{ sort_order: 1 }, { sort_order: 2 }]);

		await expect(
			org.library.reorder([
				{ id: first, expectedSortOrder: 1, sortOrder: 5 },
				{ id: second, expectedSortOrder: 9, sortOrder: 6 }
			])
		).rejects.toMatchObject({ status: 409 });

		expect(await org.sortOrders([first, second])).toEqual([1, 2]);
	});

	it('answers 404 for a missing, archived or foreign task, and saves none of the changes', async () => {
		const org = await libraryOrganization();
		const other = await libraryOrganization();
		const [live, archived] = await org.seed([
			{ sort_order: 1 },
			{ sort_order: 2, archived_at: '2026-01-01T00:00:00Z' }
		]);
		const [foreign] = await other.seed([{ sort_order: 1 }]);

		for (const id of [archived, foreign, randomUUID()]) {
			await expect(
				org.library.reorder([
					{ id: live, expectedSortOrder: 1, sortOrder: 7 },
					{ id, expectedSortOrder: 2, sortOrder: 8 }
				])
			).rejects.toMatchObject({ status: 404 });
		}

		expect(await org.sortOrders([live, archived])).toEqual([1, 2]);
		expect(await other.sortOrders([foreign])).toEqual([1]);
	});

	it('refuses a viewer, and an order that names a task twice or a negative position', async () => {
		const org = await libraryOrganization();
		const [first, second] = await org.seed([{ sort_order: 1 }, { sort_order: 2 }]);

		await expect(org.viewerLibrary.reorder([{ id: first, expectedSortOrder: 1, sortOrder: 2 }])).rejects.toMatchObject({
			status: 403
		});
		await expect(
			org.library.reorder([
				{ id: first, expectedSortOrder: 1, sortOrder: 2 },
				{ id: first, expectedSortOrder: 1, sortOrder: 3 }
			])
		).rejects.toMatchObject({ status: 400 });
		await expect(org.library.reorder([{ id: second, expectedSortOrder: 2, sortOrder: -1 }])).rejects.toMatchObject({
			status: 400
		});

		expect(await org.sortOrders([first, second])).toEqual([1, 2]);
	});
});
