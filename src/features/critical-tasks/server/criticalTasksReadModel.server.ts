import type { SupabaseClient } from '$lib/server/database';
import { SUPABASE_PAGE_SIZE, selectAllSupabaseRows } from '$lib/server/supabasePagination.server';
import type { CriticalTasksReadModelFilters, CriticalTasksReadModelPort } from '../contracts';
import { mapPersonnelIctCompletion, type SavedPersonnelIctCompletion } from './personnelIctCompletionMapping.server';

const CONCURRENT_READS = 4;
const TASKS_ASSUMED_WITHOUT_FILTER = 20;

function hasEmptyFilter(values?: string[]): boolean {
	return Array.isArray(values) && values.length === 0;
}

function normalizeIds(values?: string[]): string[] | null {
	if (!values || values.length === 0) return null;
	return [...new Set(values)];
}

export function createSupabaseCriticalTasksReadModelAdapter(supabase: SupabaseClient): CriticalTasksReadModelPort {
	async function readLatest(orgId: string, personnelIds: string[] | null, taskIds: string[] | null) {
		const { data, error } = await selectAllSupabaseRows<SavedPersonnelIctCompletion>(async (from, to) =>
			supabase
				.rpc('latest_active_personnel_ict_completions', {
					p_organization_id: orgId,
					p_personnel_ids: personnelIds,
					p_ict_task_ids: taskIds
				})
				.order('personnel_id')
				.order('ict_task_id')
				.range(from, to)
		);
		if (error) throw new Error((error as { message: string }).message);
		return data ?? [];
	}

	return {
		async findLatestCompletions(orgId: string, filters: CriticalTasksReadModelFilters = {}) {
			if (hasEmptyFilter(filters.personnelIds) || hasEmptyFilter(filters.taskIds)) {
				return [];
			}

			const people = normalizeIds(filters.personnelIds)?.sort() ?? null;
			const taskIds = normalizeIds(filters.taskIds);
			if (!people) return (await readLatest(orgId, null, taskIds)).map(mapPersonnelIctCompletion);

			// Rows come back ordered by personnel id, so sorted chunks concatenate in the same order.
			const perRead = Math.max(1, Math.floor(SUPABASE_PAGE_SIZE / (taskIds?.length ?? TASKS_ASSUMED_WITHOUT_FILTER)));
			const chunks: string[][] = [];
			for (let index = 0; index < people.length; index += perRead) chunks.push(people.slice(index, index + perRead));

			const rows: SavedPersonnelIctCompletion[] = [];
			for (let index = 0; index < chunks.length; index += CONCURRENT_READS) {
				const batch = await Promise.all(
					chunks.slice(index, index + CONCURRENT_READS).map((chunk) => readLatest(orgId, chunk, taskIds))
				);
				for (const chunkRows of batch) rows.push(...chunkRows);
			}
			return rows.map(mapPersonnelIctCompletion);
		}
	};
}
