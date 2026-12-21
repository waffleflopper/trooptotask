interface PersonnelMemoryReadOptions {
	select?: string;
	inFilters?: Record<string, unknown[]>;
	isNull?: Record<string, boolean>;
	orderBy?: Array<{ column: string; ascending: boolean }>;
	limit?: number;
}

export interface PersonnelMemoryStore {
	findOne<T>(table: string, orgId: string, filters: Record<string, unknown>, select?: string): Promise<T | null>;
	findMany<T>(
		table: string,
		orgId: string,
		filters?: Record<string, unknown>,
		options?: PersonnelMemoryReadOptions
	): Promise<T[]>;
	findManyWithCount<T>(
		table: string,
		orgId: string,
		filters?: Record<string, unknown>,
		options?: PersonnelMemoryReadOptions
	): Promise<{ data: T[]; count: number | null }>;
	insert<T>(table: string, orgId: string, data: Record<string, unknown>, select?: string): Promise<T>;
	insertMany<T>(table: string, orgId: string, data: Record<string, unknown>[], select?: string): Promise<T[]>;
	update<T>(table: string, orgId: string, id: string, data: Record<string, unknown>, select?: string): Promise<T>;
	delete(table: string, orgId: string, id: string): Promise<void>;
	deleteWhere(table: string, orgId: string, filters: Record<string, unknown>): Promise<void>;
}

import {
	type PersonnelRecordPersistence,
	type PersonnelRosterReader,
	type GroupPersistence,
	type SelfPinPersistence
} from './contracts';
import {
	LOSS_CANDIDATE_FIELDS,
	PERSONNEL_FIELDS,
	toLossCandidate,
	toPersonnel,
	type LossCandidateRow,
	personnelEditableRow,
	personnelInsertRow
} from './personnelPersistenceMapping.server';
import type { GroupCoverage } from '$lib/access/memberAccessShape';
import { visibleGroupIds } from './groupCatalog.server';

export function createInMemoryPersonnelRecordPersistence(
	store: PersonnelMemoryStore,
	orgId: string
): PersonnelRecordPersistence {
	async function find(select: string, filters: Record<string, unknown>) {
		return store.findOne<Record<string, unknown>>('personnel', orgId, filters, select);
	}
	const reference = (row: Record<string, unknown>) => ({
		rank: row.rank as string,
		firstName: row.first_name as string,
		lastName: row.last_name as string,
		groupId: (row.group_id as string | null) ?? null,
		archivedAt: (row.archived_at as string | null) ?? null
	});
	return {
		async findBySlug(slug) {
			const row = await find(PERSONNEL_FIELDS, { slug });
			return row ? toPersonnel(row) : null;
		},
		async findById(id) {
			const row = await find(PERSONNEL_FIELDS, { id });
			return row ? toPersonnel(row) : null;
		},
		async findWriteReference(id) {
			const row = await find('rank, first_name, last_name, group_id, archived_at', { id });
			return row ? reference(row) : null;
		},
		async findGroupReference(id) {
			const row = await find('group_id', { id });
			return row ? { groupId: (row.group_id as string | null) ?? null } : null;
		},
		async listArchiveCandidates(ids) {
			if (!ids.length) return [];
			return (
				await store.findMany<Record<string, unknown>>('personnel', orgId, undefined, {
					select: 'id, rank, first_name, last_name, group_id, archived_at',
					inFilters: { id: [...new Set(ids)] }
				})
			).map((row) => ({ id: row.id as string, ...reference(row) }));
		},
		listImportSlugs: () => store.findMany('personnel', orgId, undefined, { select: 'slug' }),
		async listSlugCandidates(prefix) {
			const rows = await store.findMany<{ id: string; slug: string | null }>('personnel', orgId, undefined, {
				select: 'id, slug'
			});
			return rows.filter((row) => row.slug?.toLowerCase().startsWith(prefix.toLowerCase()));
		},
		async listBackfillCandidates() {
			return (
				await store.findMany<Record<string, unknown>>('personnel', orgId, undefined, { isNull: { archived_at: true } })
			).map((row) => ({
				id: row.id as string,
				rank: row.rank as string,
				firstName: row.first_name as string,
				lastName: row.last_name as string,
				groupId: (row.group_id as string | null) ?? null,
				ets: (row.ets as string | null) ?? null,
				deros: (row.deros as string | null) ?? null
			}));
		},
		listRankReferences: () => store.findMany('personnel', orgId, undefined, { select: 'rank' }),
		async findDisplayNamesByIds(ids) {
			if (!ids.length) return new Map();
			const rows = await store.findMany<Record<string, unknown>>('personnel', orgId, undefined, {
				select: 'id, rank, last_name',
				inFilters: { id: [...new Set(ids)] }
			});
			return new Map(rows.map((row) => [row.id as string, `${row.rank} ${row.last_name}`]));
		},
		async create(input) {
			return toPersonnel(await store.insert('personnel', orgId, personnelInsertRow(input, orgId), PERSONNEL_FIELDS));
		},
		async createMany(inputs) {
			if (!inputs.length) return [];
			return (
				await store.insertMany<Record<string, unknown>>(
					'personnel',
					orgId,
					inputs.map((input) => personnelInsertRow(input, orgId)),
					PERSONNEL_FIELDS
				)
			).map(toPersonnel);
		},
		async updateEditable(id, patch, options) {
			const person = await store.findOne<{ archived_at?: string | null }>('personnel', orgId, { id });
			if (!person || (options?.onlyActive && person.archived_at != null)) {
				return null;
			}
			return toPersonnel(
				await store.update(
					'personnel',
					orgId,
					id,
					Object.fromEntries(Object.entries(personnelEditableRow(patch)).filter(([, value]) => value !== undefined)),
					PERSONNEL_FIELDS
				)
			);
		},
		async updateDates(id, patch) {
			return toPersonnel(await store.update('personnel', orgId, id, patch));
		},
		async moveToGroup(moves) {
			const rows = await store.findMany<{ id: string; group_id?: string | null }>('personnel', orgId, undefined, {
				select: 'id, group_id',
				inFilters: { id: moves.map((move) => move.id) },
				isNull: { archived_at: true }
			});
			const move = new Map(moves.map((entry) => [entry.id, entry]));
			const moving = rows.filter((row) => (row.group_id ?? null) === (move.get(row.id)?.fromGroupId ?? null));
			for (const row of moving)
				await store.update('personnel', orgId, row.id, { group_id: move.get(row.id)?.toGroupId });
			return moving.map((row) => row.id);
		},
		async setEditableField(ids, change) {
			const rows = await store.findMany<{ id: string }>('personnel', orgId, undefined, {
				select: 'id',
				inFilters: { id: [...new Set(ids)] },
				isNull: { archived_at: true }
			});
			const patch = Object.fromEntries(
				Object.entries(personnelEditableRow({ [change.field]: change.value })).filter(
					([, value]) => value !== undefined
				)
			);
			for (const row of rows) await store.update('personnel', orgId, row.id, patch);
			return rows.map((row) => row.id);
		},
		delete: (id) => store.delete('personnel', orgId, id)
	};
}
export function createInMemoryPersonnelRosterReader(store: PersonnelMemoryStore, orgId: string): PersonnelRosterReader {
	return {
		async list(options = {}) {
			const status = options.status ?? 'active';
			const rows = await store.findMany<Record<string, unknown>>('personnel', orgId, undefined, {
				select: PERSONNEL_FIELDS,
				isNull: status === 'all' ? undefined : { archived_at: status === 'active' },
				orderBy:
					options.order === 'archived-newest'
						? [
								{ column: 'archived_at', ascending: false },
								{ column: 'id', ascending: true }
							]
						: [
								{ column: 'last_name', ascending: true },
								{ column: 'first_name', ascending: true },
								{ column: 'id', ascending: true }
							]
			});
			return rows.map(toPersonnel);
		},
		async countArchived() {
			const { count } = await store.findManyWithCount('personnel', orgId, undefined, {
				select: 'id',
				isNull: { archived_at: false },
				limit: 0
			});
			return count ?? 0;
		},
		async findOldestArchivedAt() {
			const [oldest] = await store.findMany<{ archived_at: string }>('personnel', orgId, undefined, {
				select: 'archived_at',
				isNull: { archived_at: false },
				orderBy: [{ column: 'archived_at', ascending: true }],
				limit: 1
			});
			return oldest?.archived_at ?? null;
		},
		async listLossCandidates() {
			const rows = await store.findMany<LossCandidateRow>('personnel', orgId, undefined, {
				select: LOSS_CANDIDATE_FIELDS,
				isNull: { archived_at: true },
				orderBy: [{ column: 'id', ascending: true }]
			});
			return rows.filter((row) => row.ets || row.deros).map(toLossCandidate);
		}
	};
}
export function createInMemoryGroupPersistence(
	store: PersonnelMemoryStore,
	orgId: string,
	scopeSet: GroupCoverage
): GroupPersistence {
	const map = (row: Record<string, unknown>) => ({
		id: row.id as string,
		name: row.name as string,
		sortOrder: row.sort_order as number,
		parentId: (row.parent_id as string | null) ?? null,
		depth: (row.depth ?? 1) as 1 | 2 | 3
	});
	async function rows(select: string, requestedIds?: string[]) {
		const ids = visibleGroupIds(scopeSet, requestedIds);
		if (ids?.length === 0) return [];
		return store.findMany<Record<string, unknown>>('groups', orgId, undefined, {
			select,
			inFilters: ids ? { id: ids } : undefined,
			orderBy: [
				{ column: 'sort_order', ascending: true },
				{ column: 'name', ascending: true },
				{ column: 'id', ascending: true }
			]
		});
	}
	return {
		async listCatalog() {
			return (await rows('*')).map(map);
		},
		async findReference(id) {
			const [row] = await rows('id', [id]);
			return row ? { id: row.id as string } : null;
		},
		create() {
			throw new Error('The in-memory Groups store rows only. Stub create in the test, Postgres computes the depth.');
		},
		async rename(id, name) {
			return map(await store.update('groups', orgId, id, { name }));
		},
		async setOrder(ids) {
			for (const [index, id] of ids.entries()) await store.update('groups', orgId, id, { sort_order: index });
		},
		move() {
			throw new Error('The in-memory Groups store rows only. Stub move in the test, Postgres computes the path.');
		},
		async countActiveMembers() {
			const ids = visibleGroupIds(scopeSet);
			const people = await store.findMany<{ group_id: string | null; archived_at: string | null }>('personnel', orgId);
			const counts = new Map<string, number>();
			for (const person of people) {
				if (!person.group_id || person.archived_at || (ids && !ids.includes(person.group_id))) continue;
				counts.set(person.group_id, (counts.get(person.group_id) ?? 0) + 1);
			}
			return counts;
		},
		async countArchivedMembers(groupIds) {
			const people = await store.findMany<{ group_id: string | null; archived_at: string | null }>('personnel', orgId);
			return people.filter((person) => person.archived_at && person.group_id && groupIds.includes(person.group_id))
				.length;
		},
		deleteWithReassignment() {
			throw new Error(
				'The in-memory Groups store rows only. Stub deleteWithReassignment in the test, Postgres moves the members.'
			);
		}
	};
}
export function createInMemorySelfPinPersistence(
	store: PersonnelMemoryStore,
	orgId: string,
	userId: string
): SelfPinPersistence {
	return {
		async listGroupIds() {
			return (
				await store.findMany<{ group_id: string }>(
					'user_pinned_groups',
					orgId,
					{ user_id: userId },
					{
						select: 'group_id',
						orderBy: [
							{ column: 'sort_order', ascending: true },
							{ column: 'id', ascending: true }
						]
					}
				)
			).map((row) => row.group_id);
		},
		async insert(input) {
			const row = await store.insert<{ id: string; group_id: string; sort_order: number }>(
				'user_pinned_groups',
				orgId,
				{ user_id: userId, group_id: input.groupId, sort_order: input.sortOrder ?? 0 }
			);
			return { id: row.id, groupId: row.group_id, sortOrder: row.sort_order };
		},
		async remove(groupId) {
			await store.deleteWhere('user_pinned_groups', orgId, { user_id: userId, group_id: groupId });
		}
	};
}
