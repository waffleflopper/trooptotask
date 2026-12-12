import type {
	CalendarAssignmentReader,
	CalendarAssignmentReplacementPort,
	CalendarAvailabilityPersistence,
	CalendarAvailabilityRemovalPort,
	CalendarCatalogPersistence
} from './contracts';
import {
	ROSTER_CHANGED,
	STARTING_NUMBERS_LOCKED,
	effectiveRosterFormStart,
	type CalendarProjectionReader,
	type CalendarTaskingWorkspaceReader
} from './index.server';
import type { OrganizationAccessGrant } from '$lib/access/memberAccessShape';
import { fail } from '$lib/errors';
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

export function createInMemoryCalendarAssignmentReplacementPort(
	rawStore: InMemoryDataStore
): CalendarAssignmentReplacementPort {
	return {
		replace: rawStore.replaceDailyAssignmentSlots.bind(rawStore),
		async writeRoster(orgId, slots) {
			const rows = await rawStore.findMany<{ date: string; assignment_type_id: string; assignee_id: string }>(
				'daily_assignments',
				orgId,
				undefined,
				{ inFilters: { date: [...new Set(slots.map((slot) => slot.date))] } }
			);
			const current = new Map(rows.map((row) => [`${row.date}::${row.assignment_type_id}`, row.assignee_id]));
			if (slots.some((slot) => (current.get(`${slot.date}::${slot.assignmentTypeId}`) ?? null) !== slot.was)) {
				fail(409, 'This assignment slot is unavailable. Refresh the Calendar and try again.');
			}
			return rawStore.replaceDailyAssignmentSlots(orgId, [], slots);
		},
		async setRosterStartingNumbers(orgId, input) {
			const typeId = input.assignmentTypeId;
			const forms = await rawStore.findMany<{ id: string; starts_on: string; ends_on: string | null }>(
				'roster_forms',
				orgId,
				{ assignment_type_id: typeId }
			);
			const form = forms.find((candidate) => candidate.ends_on === null);
			if (form?.id !== input.formId) fail(409, ROSTER_CHANGED);
			const numbers = await rawStore.findMany<{ origin: 'carried' | 'typed' }>('roster_starting_numbers', orgId, {
				form_id: form.id
			});
			const days = await rawStore.findMany<{ date: string; assignee_id: string; source?: string }>(
				'daily_assignments',
				orgId,
				{ assignment_type_id: typeId }
			);
			const groups = new Set((await rawStore.findMany<{ id: string }>('groups', orgId)).map(({ id }) => id));
			const personDays = days.filter(({ assignee_id }) => !groups.has(assignee_id));
			const start = effectiveRosterFormStart({
				startsOn: form.starts_on,
				hasClosedPredecessor: forms.some((candidate) => candidate.ends_on !== null),
				hasCarriedNumbers: numbers.some(({ origin }) => origin === 'carried'),
				firstAssignment: personDays.map(({ date }) => date).sort()[0] ?? null
			});
			if (
				numbers.some((number) => number.origin === 'carried') ||
				personDays.some((day) => day.date >= start && day.date <= input.today)
			) {
				fail(409, STARTING_NUMBERS_LOCKED);
			}
			const moved = input.repicks.some(
				(repick) =>
					!days.some((day) => day.date === repick.date && day.assignee_id === repick.was && day.source === 'roster')
			);
			if (moved) fail(409, ROSTER_CHANGED);
			await rawStore.deleteWhere('roster_starting_numbers', orgId, { form_id: form.id });
			await rawStore.insertMany(
				'roster_starting_numbers',
				orgId,
				input.numbers.map(({ personId, track, count }) => ({
					form_id: form.id,
					personnel_id: personId,
					track,
					count,
					origin: 'typed'
				}))
			);
			if (!input.repicks.length) return [];
			return rawStore.replaceDailyAssignmentSlots(
				orgId,
				[],
				input.repicks.map(({ date, assigneeId }) => ({
					date,
					assignmentTypeId: typeId,
					assigneeId,
					source: 'roster'
				}))
			);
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
			if (removed.length) {
				await rawStore.deleteManyByIds(
					'availability_undo',
					orgId,
					removed.map((row) => row.id)
				);
				await rawStore.insertMany(
					'availability_undo',
					orgId,
					removed.map((row) => ({ ...row }))
				);
			}
			return deleted;
		}
	};
}
