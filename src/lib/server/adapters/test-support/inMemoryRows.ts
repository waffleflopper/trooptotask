import { fixtureScopeRules } from './fixtureScopeRules';
import type { FixtureFindOptions, FixtureFindResult, FixtureRowStore } from './inMemoryRows.types';
import { createScopedFixtureRows } from './scopedFixtureRows';
import type { AssignmentSlotChange, AssignmentSource, SavedAssignment } from '$features/calendar/contracts';
import type { OrganizationAccessGrant } from '$lib/access/memberAccessShape';

export type Row = Record<string, unknown>;

type TableStore = Map<string, Row[]>;

export type InMemoryDataStore = ReturnType<typeof createInMemoryDataStore>;

function getOrgColumn(table: string): string {
	switch (table) {
		case 'audit_logs':
		case 'data_exports':
		case 'dashboard_configs':
			return 'org_id';
		case 'organizations':
			return 'id';
		default:
			return 'organization_id';
	}
}

type CompareAndUpdate = { id: string; expected: Record<string, unknown>; patch: Record<string, unknown> };

type CompareAndUpdateResult<T> = { status: 'updated'; rows: T[] } | { status: 'missing' | 'stale' };

export function createInMemoryDataStore(): FixtureRowStore & {
	seed(table: string, rows: Row[]): void;
	compareAndUpdateMany<T>(
		table: string,
		orgId: string,
		updates: CompareAndUpdate[],
		scope?: Pick<FixtureFindOptions, 'filters' | 'isNull'>
	): Promise<CompareAndUpdateResult<T>>;
	replaceDailyAssignmentSlots(
		orgId: string,
		replaceDays: string[],
		slots: readonly (AssignmentSlotChange & { source?: AssignmentSource })[]
	): Promise<SavedAssignment[]>;
} {
	const tables: TableStore = new Map();

	function getRows(table: string): Row[] {
		if (!tables.has(table)) {
			tables.set(table, []);
		}
		return tables.get(table)!;
	}

	function matchesFilters(table: string, row: Row, orgId: string, filters?: Record<string, unknown>): boolean {
		const orgColumn = getOrgColumn(table);
		if (row[orgColumn] !== orgId) return false;
		if (!filters) return true;
		return Object.entries(filters).every(([key, value]) => row[key] === value);
	}

	function applyFilters(
		table: string,
		rows: Row[],
		orgId: string,
		filters?: Record<string, unknown>,
		options?: FixtureFindOptions
	): Row[] {
		const allFilters = { ...filters, ...options?.filters };
		let results = rows.filter((row) =>
			matchesFilters(table, row, orgId, Object.keys(allFilters).length > 0 ? allFilters : undefined)
		);

		if (options?.inFilters) {
			for (const [key, values] of Object.entries(options.inFilters)) {
				results = results.filter((row) => values.includes(row[key]));
			}
		}

		if (options?.notInFilters) {
			for (const [key, values] of Object.entries(options.notInFilters)) {
				results = results.filter((row) => !values.includes(row[key]));
			}
		}

		if (options?.isNull) {
			for (const [key, shouldBeNull] of Object.entries(options.isNull)) {
				results = results.filter((row) => (shouldBeNull ? row[key] == null : row[key] != null));
			}
		}

		if (options?.ilikeFilters) {
			for (const [key, pattern] of Object.entries(options.ilikeFilters)) {
				const regex = new RegExp('^' + pattern.replace(/%/g, '.*').replace(/_/g, '.') + '$', 'i');
				results = results.filter((row) => typeof row[key] === 'string' && regex.test(row[key] as string));
			}
		}

		if (options?.rangeFilters) {
			for (const { column, op, value } of options.rangeFilters) {
				results = results.filter((row) => {
					const rowVal = row[column];
					if (rowVal == null) return false;
					switch (op) {
						case 'gte':
							return rowVal >= value;
						case 'lte':
							return rowVal <= value;
						case 'gt':
							return rowVal > value;
						case 'lt':
							return rowVal < value;
					}
				});
			}
		}

		return results;
	}

	function applySorting(results: Row[], options?: FixtureFindOptions): Row[] {
		if (options?.orderBy && options.orderBy.length > 0) {
			results.sort((a, b) => {
				for (const { column, ascending } of options.orderBy!) {
					const aVal = a[column];
					const bVal = b[column];
					if (aVal === bVal) continue;
					if (aVal == null) return ascending ? -1 : 1;
					if (bVal == null) return ascending ? 1 : -1;
					const cmp = aVal < bVal ? -1 : 1;
					return ascending ? cmp : -cmp;
				}
				return 0;
			});
		}
		return results;
	}

	function applyPagination<T>(results: Row[], options?: FixtureFindOptions): T[] {
		let sliced = results;
		if (options?.range) {
			sliced = sliced.slice(options.range.from, options.range.toInclusive + 1);
		}
		if (options?.limit !== undefined) {
			sliced = sliced.slice(0, options.limit);
		}
		return sliced as T[];
	}

	function applyQuery<T>(
		table: string,
		rows: Row[],
		orgId: string,
		filters?: Record<string, unknown>,
		options?: FixtureFindOptions
	): T[] {
		const filtered = applyFilters(table, rows, orgId, filters, options);
		const sorted = applySorting(filtered, options);
		return applyPagination<T>(sorted, options);
	}

	return {
		seed(table: string, rows: Row[]): void {
			const existing = getRows(table);
			existing.push(...rows);
		},

		async compareAndUpdateMany<T>(
			table: string,
			orgId: string,
			updates: CompareAndUpdate[],
			scope?: Pick<FixtureFindOptions, 'filters' | 'isNull'>
		): Promise<CompareAndUpdateResult<T>> {
			const found = new Map(
				applyFilters(table, getRows(table), orgId, undefined, {
					...scope,
					inFilters: { id: updates.map((update) => update.id) }
				}).map((row) => [row.id, row])
			);
			if (updates.some((update) => !found.has(update.id))) return { status: 'missing' };
			const unchanged = updates.every((update) =>
				Object.entries(update.expected).every(([column, value]) => found.get(update.id)![column] === value)
			);
			if (!unchanged) return { status: 'stale' };
			return {
				status: 'updated',
				rows: updates.map((update) => ({ ...Object.assign(found.get(update.id)!, update.patch) }) as T)
			};
		},

		async replaceDailyAssignmentSlots(orgId, replaceDays, slots) {
			const rows = getRows('daily_assignments');
			const days = new Set(replaceDays);
			const slotKeys = new Set(slots.map((slot) => `${slot.date}::${slot.assignmentTypeId}`));
			const retained = rows.filter(
				(row) =>
					row.organization_id !== orgId ||
					(!days.has(String(row.date)) && !slotKeys.has(`${row.date}::${row.assignment_type_id}`))
			);
			const existingSlots = new Map(
				rows
					.filter((row) => row.organization_id === orgId)
					.map((row) => [`${row.date}::${row.assignment_type_id}`, row])
			);
			const inserted = slots
				.filter((slot) => slot.assigneeId)
				.map((slot) => {
					const existing = existingSlots.get(`${slot.date}::${slot.assignmentTypeId}`);
					return {
						...existing,
						id: existing ? String(existing.id) : crypto.randomUUID(),
						organization_id: orgId,
						date: slot.date,
						assignment_type_id: slot.assignmentTypeId,
						assignee_id: slot.assigneeId,
						...(!existing ? { created_at: new Date().toISOString() } : {}),
						source:
							slot.source === 'roster'
								? 'roster'
								: existing?.assignee_id === slot.assigneeId
									? (existing.source ?? 'manual')
									: 'manual'
					};
				})
				.sort((a, b) => a.date.localeCompare(b.date) || a.assignment_type_id.localeCompare(b.assignment_type_id));
			rows.splice(0, rows.length, ...retained, ...inserted);
			return inserted.map((row) => ({
				id: row.id,
				date: row.date,
				assignmentTypeId: row.assignment_type_id,
				assigneeId: row.assignee_id,
				organization_id: row.organization_id,
				...(typeof row.created_at === 'string' ? { created_at: row.created_at } : {})
			}));
		},

		async findOne<T>(table: string, orgId: string, filters: Record<string, unknown>): Promise<T | null> {
			const rows = getRows(table);
			const match = rows.find((row) => matchesFilters(table, row, orgId, filters));
			return (match as T) ?? null;
		},

		async findMany<T>(
			table: string,
			orgId: string,
			filters?: Record<string, unknown>,
			options?: FixtureFindOptions
		): Promise<T[]> {
			return applyQuery<T>(table, getRows(table), orgId, filters, options);
		},

		async findManyWithCount<T>(
			table: string,
			orgId: string,
			filters?: Record<string, unknown>,
			options?: FixtureFindOptions
		): Promise<FixtureFindResult<T>> {
			const filtered = applyFilters(table, getRows(table), orgId, filters, options);
			const count = filtered.length;
			const data = applyPagination<T>(applySorting(filtered, options), options);
			return { data, count };
		},

		async insert<T>(table: string, orgId: string, data: Record<string, unknown>): Promise<T> {
			if (
				table === 'personnel_trainings' &&
				getRows(table).some(
					(row) =>
						row.organization_id === orgId &&
						row.personnel_id === data.personnel_id &&
						row.training_type_id === data.training_type_id
				)
			) {
				throw Object.assign(new Error('Training completion pair already exists'), { code: '23505' });
			}
			const row: Row = { id: crypto.randomUUID(), ...data, [getOrgColumn(table)]: orgId };
			getRows(table).push(row);
			return row as T;
		},

		async update<T>(table: string, orgId: string, id: string, data: Record<string, unknown>): Promise<T> {
			const orgColumn = getOrgColumn(table);
			const rows = getRows(table);
			const index = rows.findIndex((row) => row.id === id && row[orgColumn] === orgId);
			if (index === -1) {
				throw new Error(`Record not found: ${table}/${id}`);
			}
			Object.assign(rows[index], data);
			return rows[index] as T;
		},

		async updateById<T>(table: string, id: string, data: Record<string, unknown>): Promise<T> {
			const rows = getRows(table);
			const index = rows.findIndex((row) => row.id === id);
			if (index === -1) {
				throw new Error(`Record not found: ${table}/${id}`);
			}
			Object.assign(rows[index], data);
			return rows[index] as T;
		},

		async delete(table: string, orgId: string, id: string): Promise<void> {
			const orgColumn = getOrgColumn(table);
			const rows = getRows(table);
			const index = rows.findIndex((row) => row.id === id && row[orgColumn] === orgId);
			if (index === -1) {
				throw new Error(`Record not found: ${table}/${id}`);
			}
			rows.splice(index, 1);
		},

		async deleteManyByIds(table: string, orgId: string, ids: string[]): Promise<number> {
			const orgColumn = getOrgColumn(table);
			const rows = getRows(table);
			const idSet = new Set(ids);
			let deleted = 0;
			for (let i = rows.length - 1; i >= 0; i--) {
				if (rows[i][orgColumn] === orgId && idSet.has(rows[i].id as string)) {
					rows.splice(i, 1);
					deleted++;
				}
			}
			return deleted;
		},

		async deleteWhere(table: string, orgId: string, filters: Record<string, unknown>): Promise<void> {
			const rows = getRows(table);
			for (let i = rows.length - 1; i >= 0; i--) {
				if (matchesFilters(table, rows[i], orgId, filters)) {
					rows.splice(i, 1);
				}
			}
		},

		async deleteWhereAny(table: string, orgId: string, filterGroups: Array<Record<string, unknown>>): Promise<void> {
			if (filterGroups.length === 0) return;
			const rows = getRows(table);
			for (let i = rows.length - 1; i >= 0; i--) {
				if (filterGroups.some((filters) => matchesFilters(table, rows[i], orgId, filters))) {
					rows.splice(i, 1);
				}
			}
		},

		async insertMany<T>(table: string, orgId: string, rows: Record<string, unknown>[]): Promise<T[]> {
			const tableRows = getRows(table);
			const inserted: Row[] = [];
			for (const data of rows) {
				const row: Row = { id: crypto.randomUUID(), ...data, [getOrgColumn(table)]: orgId };
				tableRows.push(row);
				inserted.push(row);
			}
			return inserted as T[];
		},

		async upsertMany<T>(
			table: string,
			orgId: string,
			rows: Record<string, unknown>[],
			options: { onConflict: string }
		): Promise<T[]> {
			if (rows.length === 0) return [];

			const conflictColumns = options.onConflict
				.split(',')
				.map((column) => column.trim())
				.filter(Boolean);
			if (conflictColumns.length === 0) {
				throw new Error('upsertMany requires at least one conflict column');
			}

			const orgColumn = getOrgColumn(table);
			const tableRows = getRows(table);
			const upserted: Row[] = [];

			for (const data of rows) {
				const withOrg: Row = { ...data, [orgColumn]: orgId };
				const existing = tableRows.find(
					(row) => row[orgColumn] === orgId && conflictColumns.every((column) => row[column] === withOrg[column])
				);

				if (existing) {
					Object.assign(existing, withOrg, { id: existing.id });
					upserted.push(existing);
					continue;
				}

				const inserted: Row = { id: crypto.randomUUID(), ...withOrg };
				tableRows.push(inserted);
				upserted.push(inserted);
			}

			return upserted as T[];
		}
	};
}

export function createScopedTestStores(auth: OrganizationAccessGrant): {
	store: InMemoryDataStore;
	rawStore: InMemoryDataStore;
} {
	const rawStore = createInMemoryDataStore();
	if (auth.scopeSet.kind === 'organization') {
		return { store: rawStore, rawStore };
	}

	const scopedStore = Object.assign(createScopedFixtureRows(rawStore, auth.scopeSet, fixtureScopeRules), {
		seed: rawStore.seed
	}) as InMemoryDataStore;

	return {
		store: scopedStore,
		rawStore
	};
}
