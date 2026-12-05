import { expect, it } from 'vitest';
import type { IctTask } from '../criticalTasks.types';
import { getActiveIctTasksForLibrary, planIctTaskMove } from '../utils/ictTaskLibrary';
import { createWritePortsContext } from './criticalTasksPersistence.test-support.server';
import { reorderIctTasks } from './ictTaskOperations.server';

const taskIdForCode = (code: string) => `00000000-0000-4000-8000-0000000000${code.toLowerCase().repeat(2)}`;

it.each([
	{
		entries: [
			['B', 0],
			['C', 0],
			['D', 1],
			['A', 2]
		],
		first: 0,
		second: 2,
		winner: ['C', 'B', 'D', 'A']
	},
	{
		entries: [
			['B', 0],
			['D', 0],
			['A', 1],
			['E', 1],
			['C', 2]
		],
		first: 1,
		second: 3,
		winner: ['B', 'A', 'D', 'E', 'C']
	}
])('refuses the stale disjoint move after edge $first wins in $entries', async ({ entries, first, second, winner }) => {
	const ctx = createWritePortsContext();
	ctx.rawStore.seed(
		'ict_tasks',
		entries.map(([code, sort_order]) => ({
			id: taskIdForCode(code as string),
			task_code: code,
			title: code,
			sort_order,
			organization_id: 'test-org',
			archived_at: null
		}))
	);
	const tasks: IctTask[] = getActiveIctTasksForLibrary(await ctx.criticalTaskLibrary.listCatalog());
	const firstPlan = planIctTaskMove(tasks, first, 1);
	const secondPlan = planIctTaskMove(tasks, second, 1);
	if (firstPlan.status !== 'ready' || secondPlan.status !== 'ready') throw new Error('Expected supported moves');
	await reorderIctTasks(ctx, { changes: firstPlan.changes });
	await expect(reorderIctTasks(ctx, { changes: secondPlan.changes })).rejects.toMatchObject({ status: 409 });
	expect(getActiveIctTasksForLibrary(await ctx.criticalTaskLibrary.listCatalog()).map(({ id }) => id)).toEqual(
		winner.map(taskIdForCode)
	);
});

it('allows independent gapped moves to commute', async () => {
	const ctx = createWritePortsContext();
	ctx.rawStore.seed(
		'ict_tasks',
		['A', 'B', 'C', 'D', 'E', 'F'].map((code, index) => ({
			id: taskIdForCode(code),
			task_code: code,
			title: code,
			sort_order: index * 10,
			organization_id: 'test-org',
			archived_at: null
		}))
	);
	const tasks = getActiveIctTasksForLibrary(await ctx.criticalTaskLibrary.listCatalog());
	const first = planIctTaskMove(tasks, 0, 1);
	const second = planIctTaskMove(tasks, 4, 1);
	if (first.status !== 'ready' || second.status !== 'ready') throw new Error('Expected supported moves');
	await reorderIctTasks(ctx, { changes: first.changes });
	await reorderIctTasks(ctx, { changes: second.changes });
	expect(getActiveIctTasksForLibrary(await ctx.criticalTaskLibrary.listCatalog()).map(({ id }) => id)).toEqual(
		['B', 'A', 'C', 'D', 'F', 'E'].map(taskIdForCode)
	);
});
