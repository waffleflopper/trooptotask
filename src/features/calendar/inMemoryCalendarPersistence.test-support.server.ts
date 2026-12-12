import type { createInMemoryDataStore } from '$lib/server/adapters/test-support/inMemoryRows';

type CalendarMemoryStore = Pick<
	ReturnType<typeof createInMemoryDataStore>,
	'findOne' | 'findMany' | 'insert' | 'update' | 'delete' | 'deleteWhere' | 'insertMany' | 'deleteManyByIds'
>;
import type { PoolRules, TrackId, WeekendMode } from './roster/rosterTypes';
import type {
	AvailabilityCreate,
	CalendarAssignmentReader,
	CalendarAvailabilityPersistence,
	CalendarAvailabilityRemovalPort,
	CalendarCatalogPersistence
} from './contracts';
import {
	toAssignment,
	toAssignmentType,
	toAvailability,
	toClosedFormMonth,
	toOpenRosterForm,
	toSpecialDay,
	toStatusType,
	type AssignmentRow,
	type AssignmentTypeRow,
	type AvailabilityRow,
	toRosterSwap,
	type RosterSwapRow,
	type RosterExcusalRow,
	type SpecialDayRow,
	type StatusTypeRow
} from './calendarPersistenceMapping.server';
import { lastDayOf } from './utils/da6View';

const compareIds = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

type RosterFormMemoryRow = {
	id: string;
	assignment_type_id: string;
	starts_on: string;
	ends_on: string | null;
	rules: { pool: PoolRules | null; weekendMode: WeekendMode };
	record: unknown;
};
type RosterExcusalMemoryRow = RosterExcusalRow & { id: string; assignment_type_id: string; ends_on: string | null };

function stubbed(method: string): never {
	throw new Error(`The in-memory Calendar fake stores rows only. Stub ${method} in the test.`);
}

// Postgres owns the Calendar's persistence rules (ADR 0014), so these fakes store rows and check nothing. A test
// that needs a refusal or a result the database computes stubs the method; the real answers are pinned in the
// calendar*Persistence, dailyAssignmentPersistence and rosterSwapPersistence *.server.contract.test.ts files.
export function createInMemoryCalendarCatalogPersistence(
	store: CalendarMemoryStore,
	orgId: string
): CalendarCatalogPersistence {
	const withEffectDefault = (row: StatusTypeRow): StatusTypeRow => ({
		...row,
		roster_effect: row.roster_effect ?? 'A'
	});
	async function updateExisting<T>(table: string, id: string, patch: Record<string, unknown>): Promise<T | null> {
		if (!(await store.findOne(table, orgId, { id }))) return null;
		return store.update<T>(table, orgId, id, patch);
	}
	async function withExcusals(rows: AssignmentTypeRow[]): Promise<AssignmentTypeRow[]> {
		const excusals = await store.findMany<RosterExcusalMemoryRow>('roster_excusals', orgId);
		return rows.map((row) => ({
			...row,
			roster_excusals: excusals.filter((excusal) => excusal.assignment_type_id === row.id && !excusal.ends_on)
		}));
	}
	async function deleteExisting(table: string, id: string): Promise<boolean> {
		if (!(await store.findOne(table, orgId, { id }))) return false;
		await store.delete(table, orgId, id);
		return true;
	}

	return {
		async listStatusTypes() {
			return (
				await store.findMany<StatusTypeRow>('status_types', orgId, undefined, {
					orderBy: [
						{ column: 'sort_order', ascending: true },
						{ column: 'id', ascending: true }
					]
				})
			)
				.map(withEffectDefault)
				.map(toStatusType);
		},
		listStatusTypeLabels() {
			return store.findMany('status_types', orgId, undefined, { select: 'id, name' });
		},
		async createStatusType(input) {
			return toStatusType(
				await store.insert<StatusTypeRow>('status_types', orgId, {
					name: input.name,
					color: input.color ?? '#6b7280',
					text_color: input.textColor ?? '#ffffff',
					short_label: input.shortLabel ?? null,
					roster_effect: input.rosterEffect ?? 'A',
					sort_order: 0
				})
			);
		},
		async updateStatusType(id, patch) {
			const row = await updateExisting<StatusTypeRow>(
				'status_types',
				id,
				defined({
					name: patch.name,
					color: patch.color,
					text_color: patch.textColor,
					short_label: patch.shortLabel,
					roster_effect: patch.rosterEffect
				})
			);
			return row && toStatusType(withEffectDefault(row));
		},
		async setStatusTypeArchived(id, archived) {
			const row = await updateExisting<StatusTypeRow>('status_types', id, {
				archived_at: archived ? new Date().toISOString() : null
			});
			return row && toStatusType(withEffectDefault(row));
		},
		countStatusTypeRecords: () => stubbed('countStatusTypeRecords'),
		deleteStatusType(id) {
			return deleteExisting('status_types', id);
		},
		async setStatusTypeOrder(statusTypeIds) {
			for (const [position, id] of statusTypeIds.entries())
				await store.update('status_types', orgId, id, { sort_order: position });
		},
		async listAssignmentTypes() {
			return (
				await withExcusals(
					await store.findMany<AssignmentTypeRow>('assignment_types', orgId, undefined, {
						orderBy: [
							{ column: 'sort_order', ascending: true },
							{ column: 'id', ascending: true }
						]
					})
				)
			).map(toAssignmentType);
		},
		async listAssignmentTypeTargets(ids) {
			if (ids.length === 0) return [];
			return (
				await store.findMany<{ id: string; assign_to: string }>('assignment_types', orgId, undefined, {
					inFilters: { id: ids },
					select: 'id, assign_to'
				})
			).map((row) => ({
				id: row.id,
				assignTo: row.assign_to === 'group' ? ('group' as const) : ('personnel' as const)
			}));
		},
		async createAssignmentType(input) {
			const row = await store.insert<AssignmentTypeRow>('assignment_types', orgId, {
				name: input.name,
				short_name: input.shortName,
				assign_to: input.assignTo,
				color: input.color ?? '#6b7280',
				sort_order: 0,
				show_on_calendar: false,
				roster_pool_rules: input.poolRules ?? null,
				roster_weekend_mode: input.weekendMode ?? 'same'
			});
			return toAssignmentType({ ...row, roster_excusals: [] });
		},
		async updateAssignmentType(id, patch) {
			const row = await updateExisting<AssignmentTypeRow>(
				'assignment_types',
				id,
				defined({
					name: patch.name,
					short_name: patch.shortName,
					assign_to: patch.assignTo,
					color: patch.color
				})
			);
			return row && toAssignmentType((await withExcusals([row]))[0]);
		},
		deleteAssignmentType(id) {
			return deleteExisting('assignment_types', id);
		},
		async listSpecialDays(range) {
			return (
				await store.findMany<SpecialDayRow>(
					'special_days',
					orgId,
					undefined,
					range
						? {
								rangeFilters: [
									{ column: 'date', op: 'gte', value: range.rangeStart },
									{ column: 'date', op: 'lte', value: range.rangeEnd }
								],
								orderBy: [{ column: 'date', ascending: true }]
							}
						: undefined
				)
			).map(toSpecialDay);
		},
		async addClosureDays(name, dates) {
			return (
				await store.insertMany<SpecialDayRow>(
					'special_days',
					orgId,
					dates.map((date) => ({ date, name, type: 'org-closure' }))
				)
			).map(toSpecialDay);
		},
		async updateSpecialDay(id, patch) {
			const row = await updateExisting<SpecialDayRow>('special_days', id, defined({ ...patch }));
			return row && toSpecialDay(row);
		},
		deleteSpecialDay(id) {
			return deleteExisting('special_days', id);
		},
		resetFederalHolidays: () => stubbed('resetFederalHolidays'),
		setCalendarLanes: () => stubbed('setCalendarLanes'),
		async findOpenRosterForm(assignmentTypeId) {
			const form = await store.findOne<RosterFormMemoryRow>('roster_forms', orgId, {
				assignment_type_id: assignmentTypeId,
				ends_on: null
			});
			if (!form) return null;
			const numbers = await store.findMany<{
				personnel_id: string;
				track: TrackId;
				count: number;
				origin: 'typed' | 'carried';
			}>('roster_starting_numbers', orgId, { form_id: form.id });
			return toOpenRosterForm({ ...form, roster_starting_numbers: numbers });
		},
		async hasClosedRosterForm(assignmentTypeId) {
			return (
				await store.findMany<RosterFormMemoryRow>('roster_forms', orgId, { assignment_type_id: assignmentTypeId })
			).some((form) => form.ends_on !== null);
		},
		async listClosedRosterForms(assignmentTypeId, month) {
			return (
				await store.findMany<RosterFormMemoryRow>('roster_forms', orgId, { assignment_type_id: assignmentTypeId })
			)
				.filter(
					(form): form is RosterFormMemoryRow & { ends_on: string } =>
						form.ends_on !== null && form.starts_on <= lastDayOf(month) && form.ends_on >= `${month}-01`
				)
				.sort((a, b) => a.starts_on.localeCompare(b.starts_on))
				.map((form) => toClosedFormMonth(form, month));
		},
		async listRosterSwaps(assignmentTypeId, span) {
			return (await store.findMany<RosterSwapRow>('roster_swaps', orgId, { assignment_type_id: assignmentTypeId }))
				.filter((row) => [row.first_date, row.second_date].some((date) => date >= span.from && date <= span.through))
				.sort((a, b) => a.first_date.localeCompare(b.first_date) || compareIds(a.id, b.id))
				.map(toRosterSwap);
		},
		async listRosterExcusals(assignmentTypeId, span) {
			return (
				await store.findMany<RosterExcusalMemoryRow>('roster_excusals', orgId, { assignment_type_id: assignmentTypeId })
			)
				.filter((row) => row.starts_on <= span.through && (row.ends_on === null || row.ends_on >= span.from))
				.sort((a, b) => a.starts_on.localeCompare(b.starts_on) || compareIds(a.id, b.id))
				.map((row) => ({ personId: row.personnel_id, reason: row.reason, from: row.starts_on, through: row.ends_on }));
		},
		async listRosterExcusalSpans(span) {
			return (await store.findMany<RosterExcusalMemoryRow>('roster_excusals', orgId))
				.filter((row) => row.starts_on <= span.through && (row.ends_on === null || row.ends_on >= span.from))
				.sort((a, b) => a.starts_on.localeCompare(b.starts_on) || compareIds(a.id, b.id))
				.map((row) => ({
					assignmentTypeId: row.assignment_type_id,
					personId: row.personnel_id,
					from: row.starts_on,
					through: row.ends_on
				}));
		},
		async listRosterPoolSpans(span) {
			return (await store.findMany<RosterFormMemoryRow>('roster_forms', orgId))
				.filter((row) => row.starts_on <= span.through && (row.ends_on === null || row.ends_on >= span.from))
				.sort((a, b) => a.starts_on.localeCompare(b.starts_on) || compareIds(a.id, b.id))
				.map((row) => ({
					assignmentTypeId: row.assignment_type_id,
					from: row.starts_on,
					through: row.ends_on,
					pool: row.rules.pool ?? null
				}));
		},
		setRosterExcusals: () => stubbed('setRosterExcusals'),
		closeRosterForm: () => stubbed('closeRosterForm'),
		endRosterForm: () => stubbed('endRosterForm')
	};
}

export function createInMemoryCalendarAvailabilityPersistence(
	store: CalendarMemoryStore,
	{ orgId, removal }: { orgId: string; removal: CalendarAvailabilityRemovalPort }
): CalendarAvailabilityPersistence {
	const toRow = (input: AvailabilityCreate) => ({
		personnel_id: input.personnelId,
		status_type_id: input.statusTypeId,
		start_date: input.startDate,
		end_date: input.endDate,
		note: input.note ?? null
	});
	return {
		...removal,
		async listOverlapping(input) {
			return (
				await store.findMany<AvailabilityRow>(
					'availability_entries',
					orgId,
					input.personnelId === undefined ? undefined : { personnel_id: input.personnelId },
					{
						...(input.personnelIds === undefined ? {} : { inFilters: { personnel_id: input.personnelIds } }),
						rangeFilters: [
							{ column: 'end_date', op: 'gte', value: input.rangeStart },
							{ column: 'start_date', op: 'lte', value: input.rangeEnd }
						],
						...(input.orderByEndDate ? { orderBy: [{ column: 'end_date', ascending: true }] } : {})
					}
				)
			).map(toAvailability);
		},
		async listPersonnelHistory(personnelId) {
			return (
				await store.findMany<AvailabilityRow>(
					'availability_entries',
					orgId,
					{ personnel_id: personnelId },
					{ orderBy: [{ column: 'start_date', ascending: false }] }
				)
			).map(toAvailability);
		},
		async findReference(id) {
			const row = await store.findOne<{ personnel_id: string }>('availability_entries', orgId, { id }, 'personnel_id');
			return row ? { personnelId: row.personnel_id } : null;
		},
		async create(input) {
			return toAvailability(await store.insert<AvailabilityRow>('availability_entries', orgId, toRow(input)));
		},
		async update(id, patch) {
			return toAvailability(
				await store.update<AvailabilityRow>(
					'availability_entries',
					orgId,
					id,
					defined({
						status_type_id: patch.statusTypeId,
						start_date: patch.startDate,
						end_date: patch.endDate,
						note: patch.note
					})
				)
			);
		},
		async createMany(inputs) {
			if (inputs.length === 0) return [];
			return (await store.insertMany<AvailabilityRow>('availability_entries', orgId, inputs.map(toRow))).map(
				toAvailability
			);
		},
		deleteUnchanged: () => stubbed('deleteUnchanged'),
		restoreRemoved: () => stubbed('restoreRemoved'),
		insertReplacing: () => stubbed('insertReplacing')
	};
}

export function createInMemoryCalendarAssignmentReader(
	store: CalendarMemoryStore,
	orgId: string
): CalendarAssignmentReader {
	return {
		async listRange(range) {
			return (
				await store.findMany<AssignmentRow>('daily_assignments', orgId, undefined, {
					...(range.assigneeIds ? { inFilters: { assignee_id: [...range.assigneeIds] } } : {}),
					rangeFilters: [
						{ column: 'date', op: 'gte', value: range.rangeStart },
						{ column: 'date', op: 'lte', value: range.rangeEnd }
					]
				})
			).map(toAssignment);
		},
		async listDayReferences(date, assignmentTypeId) {
			return (
				await store.findMany<{ assignment_type_id: string; assignee_id: string }>(
					'daily_assignments',
					orgId,
					{ date, ...(assignmentTypeId === undefined ? {} : { assignment_type_id: assignmentTypeId }) },
					{ select: 'assignment_type_id, assignee_id' }
				)
			).map((row) => ({ assignmentTypeId: row.assignment_type_id, assigneeId: row.assignee_id }));
		},
		async listRosterDetailDays(assignmentTypeId, span) {
			return (
				await store.findMany<AssignmentRow>(
					'daily_assignments',
					orgId,
					{ assignment_type_id: assignmentTypeId },
					{
						rangeFilters: [
							{ column: 'date', op: 'gte', value: span.from },
							{ column: 'date', op: 'lte', value: span.through }
						]
					}
				)
			)
				.map(({ date, assignee_id, source }) => ({ date, assigneeId: assignee_id, source: source ?? 'manual' }))
				.sort((a, b) => a.date.localeCompare(b.date));
		},
		async listSlotReferences(slots) {
			if (slots.length === 0) return [];
			const keys = new Set(slots.map((slot) => `${slot.date}/${slot.assignmentTypeId}`));
			return (
				await store.findMany<{ date: string; assignment_type_id: string; assignee_id: string }>(
					'daily_assignments',
					orgId,
					undefined,
					{
						inFilters: {
							date: [...new Set(slots.map((slot) => slot.date))],
							assignment_type_id: [...new Set(slots.map((slot) => slot.assignmentTypeId))]
						},
						select: 'date, assignment_type_id, assignee_id'
					}
				)
			)
				.filter((row) => keys.has(`${row.date}/${row.assignment_type_id}`))
				.map((row) => ({ date: row.date, assignmentTypeId: row.assignment_type_id, assigneeId: row.assignee_id }));
		}
	};
}

function defined(patch: Record<string, unknown>): Record<string, unknown> {
	return Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
}
