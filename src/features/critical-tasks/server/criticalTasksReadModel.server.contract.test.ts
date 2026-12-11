import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { disposableSupabase, must, type DisposableSupabase } from '$lib/access/test-support/disposableSupabase.server';
import { createSupabaseCriticalTasksReadModelAdapter } from './criticalTasksReadModel.server';

let db: DisposableSupabase;

beforeAll(() => {
	db = disposableSupabase();
});

async function insertAll<T extends Record<string, unknown>>(table: string, rows: T[]) {
	const saved: { id: string }[] = [];
	for (let index = 0; index < rows.length; index += 1000) {
		saved.push(
			...(await must(
				db.service
					.from(table as 'personnel')
					.insert(rows.slice(index, index + 1000) as never)
					.select('id')
			))
		);
	}
	return saved.map(({ id }) => id);
}

function day(offset: number) {
	return new Date(Date.UTC(2026, 0, 1 + offset)).toISOString().slice(0, 10);
}

describe('Critical Tasks latest completions in Postgres', () => {
	it('returns the latest completion per person and task, in order, across many pages', async () => {
		const orgId = await db.createOrganization();
		const people = await insertAll(
			'personnel',
			Array.from({ length: 120 }, (_, index) => ({
				organization_id: orgId,
				rank: 'SGT',
				first_name: 'Contract',
				last_name: `Soldier ${index}`,
				slug: `contract-${randomUUID()}`
			}))
		);
		const tasks = await insertAll(
			'ict_tasks',
			Array.from({ length: 30 }, (_, index) => ({
				organization_id: orgId,
				task_code: `T-${index}`,
				title: `Task ${index}`
			}))
		);

		const completions = people.flatMap((personId, personIndex) =>
			tasks.flatMap((taskId, taskIndex) => {
				if ((personIndex + taskIndex) % 7 === 0) return [];
				const latest = {
					personId,
					taskId,
					completedAt: day(100 + taskIndex),
					note: `latest ${personIndex}:${taskIndex}`
				};
				const older = { personId, taskId, completedAt: day(taskIndex), note: `older ${personIndex}:${taskIndex}` };
				return personIndex % 3 === 0 ? [older, latest] : [latest];
			})
		);
		await insertAll(
			'personnel_ict_completions',
			completions.map((row) => ({
				organization_id: orgId,
				personnel_id: row.personId,
				ict_task_id: row.taskId,
				completed_at: row.completedAt,
				validation_method: 'Demonstration',
				notes: row.note
			}))
		);
		const expected = completions
			.filter((row) => row.note.startsWith('latest'))
			.sort((a, b) => a.personId.localeCompare(b.personId) || a.taskId.localeCompare(b.taskId))
			.map((row) => ({
				personnelId: row.personId,
				ictTaskId: row.taskId,
				completedAt: row.completedAt,
				notes: row.note
			}));
		expect(expected.length).toBeGreaterThan(3000);

		const viewer = await db.signInMember(orgId, { lane: 'criticalTasks', level: 'view' });
		const result = await createSupabaseCriticalTasksReadModelAdapter(viewer).findLatestCompletions(orgId, {
			personnelIds: [...people].reverse(),
			taskIds: tasks
		});

		expect(
			result.map(({ personnelId, ictTaskId, completedAt, notes }) => ({ personnelId, ictTaskId, completedAt, notes }))
		).toEqual(expected);
	});
});
