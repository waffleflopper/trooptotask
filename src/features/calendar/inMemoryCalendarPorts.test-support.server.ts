import type {
	AssignmentSlotChange,
	AssignmentSource,
	CalendarAssignmentReader,
	CalendarAssignmentReplacementPort,
	CalendarAvailabilityPersistence,
	CalendarAvailabilityRemovalPort,
	CalendarCatalogPersistence,
	SavedAssignment
} from './contracts';
import type { CalendarProjectionReader, CalendarTaskingWorkspaceReader } from './index.server';
import type { OrganizationAccessGrant } from '$lib/access/memberAccessShape';
import type { InMemoryDataStore } from '$lib/server/adapters/test-support/inMemoryRows';
import type { FixtureRowStore } from '$lib/server/adapters/test-support/inMemoryRows.types';

export type CalendarTestOptions = {
	calendarCatalogsFactory?: (rawStore: FixtureRowStore, orgId: string) => CalendarCatalogPersistence;
	calendarAvailabilityFactory?: (
		rawStore: FixtureRowStore,
		auth: OrganizationAccessGrant,
		removal: CalendarAvailabilityRemovalPort
	) => CalendarAvailabilityPersistence;
	calendarAssignmentsFactory?: (rawStore: FixtureRowStore, orgId: string) => CalendarAssignmentReader;
};

function unavailableCalendarPersistence(): never {
	throw new Error('Bind the owned Calendar persistence provider in this test context');
}

export function createTestCalendarPersistence(
	rawStore: FixtureRowStore,
	store: FixtureRowStore,
	auth: OrganizationAccessGrant,
	options?: CalendarTestOptions
): {
	calendarCatalogs: CalendarCatalogPersistence;
	calendarAvailability: CalendarAvailabilityPersistence;
	calendarAssignments: CalendarAssignmentReader;
	calendarProjection: CalendarProjectionReader;
	taskingWorkspace: CalendarTaskingWorkspaceReader;
} {
	return {
		calendarCatalogs:
			options?.calendarCatalogsFactory?.(rawStore, auth.orgId) ??
			({
				listStatusTypes: unavailableCalendarPersistence,
				listStatusTypeLabels: unavailableCalendarPersistence,
				createStatusType: unavailableCalendarPersistence,
				updateStatusType: unavailableCalendarPersistence,
				setStatusTypeArchived: unavailableCalendarPersistence,
				countStatusTypeRecords: unavailableCalendarPersistence,
				deleteStatusType: unavailableCalendarPersistence,
				setStatusTypeOrder: unavailableCalendarPersistence,
				listAssignmentTypes: unavailableCalendarPersistence,
				listAssignmentTypeTargets: unavailableCalendarPersistence,
				createAssignmentType: unavailableCalendarPersistence,
				updateAssignmentType: unavailableCalendarPersistence,
				deleteAssignmentType: unavailableCalendarPersistence,
				listSpecialDays: unavailableCalendarPersistence,
				addClosureDays: unavailableCalendarPersistence,
				updateSpecialDay: unavailableCalendarPersistence,
				deleteSpecialDay: unavailableCalendarPersistence,
				resetFederalHolidays: unavailableCalendarPersistence,
				setCalendarLanes: unavailableCalendarPersistence,
				findOpenRosterForm: unavailableCalendarPersistence,
				hasClosedRosterForm: unavailableCalendarPersistence,
				listClosedRosterForms: unavailableCalendarPersistence,
				listRosterExcusals: unavailableCalendarPersistence,
				listRosterExcusalSpans: unavailableCalendarPersistence,
				listRosterPoolSpans: unavailableCalendarPersistence,
				listRosterSwaps: unavailableCalendarPersistence,
				setRosterExcusals: unavailableCalendarPersistence,
				closeRosterForm: unavailableCalendarPersistence,
				endRosterForm: unavailableCalendarPersistence
			} satisfies CalendarCatalogPersistence),
		calendarAvailability:
			options?.calendarAvailabilityFactory?.(
				rawStore,
				auth,
				createInMemoryCalendarAvailabilityRemovalPort(rawStore, store, auth.orgId)
			) ??
			({
				listOverlapping: unavailableCalendarPersistence,
				listPersonnelHistory: unavailableCalendarPersistence,
				findReference: unavailableCalendarPersistence,
				create: unavailableCalendarPersistence,
				update: unavailableCalendarPersistence,
				createMany: unavailableCalendarPersistence,
				deleteUnchanged: unavailableCalendarPersistence,
				restoreRemoved: unavailableCalendarPersistence,
				insertReplacing: unavailableCalendarPersistence,
				findPersonnelIds: unavailableCalendarPersistence,
				deleteIds: unavailableCalendarPersistence
			} satisfies CalendarAvailabilityPersistence),
		calendarAssignments:
			options?.calendarAssignmentsFactory?.(rawStore, auth.orgId) ??
			({
				listRange: unavailableCalendarPersistence,
				listDayReferences: unavailableCalendarPersistence,
				listRosterDetailDays: unavailableCalendarPersistence,
				listSlotReferences: unavailableCalendarPersistence
			} satisfies CalendarAssignmentReader),
		calendarProjection: { read: unavailableCalendarPersistence },
		taskingWorkspace: { read: unavailableCalendarPersistence }
	};
}

type SlotWrite = AssignmentSlotChange & { source?: AssignmentSource };

// Rows only: the slot's row is rewritten in place, a blank assignee drops it and the days to replace are
// emptied. Whether the write is allowed, current or stamped roster is the database's call (the contract tests
// in dailyAssignmentPersistence.server.contract.test.ts), so a test that needs a refusal stubs the port.
async function replaceSlots(
	rawStore: InMemoryDataStore,
	orgId: string,
	replaceDays: readonly string[],
	slots: readonly SlotWrite[]
): Promise<SavedAssignment[]> {
	const existing = await rawStore.findMany<{ id: string; date: string; assignment_type_id: string }>(
		'daily_assignments',
		orgId
	);
	const slotKey = (date: string, typeId: string) => `${date}::${typeId}`;
	const byKey = new Map(existing.map((row) => [slotKey(row.date, row.assignment_type_id), row]));
	const kept = new Set(
		slots.filter((slot) => slot.assigneeId).map((slot) => slotKey(slot.date, slot.assignmentTypeId))
	);
	const dropped = existing.filter(
		(row) => replaceDays.includes(row.date) && !kept.has(slotKey(row.date, row.assignment_type_id))
	);
	await rawStore.deleteManyByIds(
		'daily_assignments',
		orgId,
		[
			...dropped,
			...slots
				.filter((slot) => !slot.assigneeId)
				.flatMap((slot) => byKey.get(slotKey(slot.date, slot.assignmentTypeId)) ?? [])
		].map((row) => row.id)
	);
	const saved: SavedAssignment[] = [];
	for (const slot of slots.filter((candidate) => candidate.assigneeId)) {
		const row = {
			date: slot.date,
			assignment_type_id: slot.assignmentTypeId,
			assignee_id: slot.assigneeId,
			source: slot.source ?? 'manual'
		};
		const current = byKey.get(slotKey(slot.date, slot.assignmentTypeId));
		const written = current
			? await rawStore.update<{ id: string; created_at?: string }>('daily_assignments', orgId, current.id, row)
			: await rawStore.insert<{ id: string; created_at?: string }>('daily_assignments', orgId, row);
		saved.push({
			id: written.id,
			date: slot.date,
			assignmentTypeId: slot.assignmentTypeId,
			assigneeId: slot.assigneeId,
			organization_id: orgId,
			...(written.created_at ? { created_at: written.created_at } : {})
		});
	}
	return saved.sort((a, b) => a.date.localeCompare(b.date) || a.assignmentTypeId.localeCompare(b.assignmentTypeId));
}

export function createInMemoryCalendarAssignmentReplacementPort(
	rawStore: InMemoryDataStore
): CalendarAssignmentReplacementPort {
	return {
		replace: (orgId, replaceDays, slots) => replaceSlots(rawStore, orgId, replaceDays, slots),
		writeRoster: (orgId, slots) => replaceSlots(rawStore, orgId, [], slots),
		async setRosterStartingNumbers() {
			throw new Error('The in-memory Calendar fake stores rows only. Stub setRosterStartingNumbers in the test.');
		}
	};
}

export function createInMemoryCalendarAvailabilityRemovalPort(
	rawStore: FixtureRowStore,
	store: FixtureRowStore,
	orgId: string
): CalendarAvailabilityRemovalPort {
	return {
		async findPersonnelIds(ids) {
			const rows = await rawStore.findMany<{ personnel_id: string }>('availability_entries', orgId, undefined, {
				inFilters: { id: ids },
				select: 'personnel_id'
			});
			return [...new Set(rows.map((row) => row.personnel_id))];
		},
		async deleteIds(ids) {
			const removed = await store.findMany<Record<string, unknown> & { id: string }>(
				'availability_entries',
				orgId,
				undefined,
				{ inFilters: { id: ids } }
			);
			const deleted = await store.deleteManyByIds(
				'availability_entries',
				orgId,
				removed.map((row) => row.id)
			);
			return deleted;
		}
	};
}
