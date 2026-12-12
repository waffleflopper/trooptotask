import {
	isArchivedPerson,
	parseWorkflowStatus,
	toArchivedPersonIds,
	type RatingSchemeDuePort,
	type RatingSchemePersistence
} from '../contracts';
import {
	createInMemoryPersonnelRatingSchemeRosterPort,
	inMemoryArchivedPersonIds,
	inMemoryPersonnelRows
} from '$features/personnel/inMemoryPersonnelPorts.test-support.server';
import { personFullName } from '$lib/domain/personName';
import type { FixtureRowStore } from '$lib/server/adapters/test-support/inMemoryRows.types';

export function unavailableRatingScheme(): RatingSchemePersistence {
	async function unavailable(): Promise<never> {
		throw new Error('Bind the owned Rating Scheme persistence in this test context');
	}
	return {
		listWorkspace: unavailable,
		findWriteReference: unavailable,
		listPersonReadiness: unavailable,
		countEntries: unavailable,
		create: unavailable,
		update: unavailable,
		delete: unavailable,
		transition: unavailable,
		setArchived: unavailable,
		changeRater: unavailable
	};
}

export function createInMemoryRatingSchemeDuePort(rawStore: FixtureRowStore): RatingSchemeDuePort {
	return {
		async listDueEntries(actor) {
			if (actor.capabilityMap.ratingScheme === 'none') return [];
			const [people, archivedIds, references] = await Promise.all([
				actor.scopeSet.kind === 'groups' ? inMemoryPersonnelRows(rawStore, actor, 'all') : null,
				inMemoryArchivedPersonIds(rawStore, actor.orgId),
				createInMemoryPersonnelRatingSchemeRosterPort(rawStore).listActiveReferences(actor)
			]);
			const rows = await rawStore.findMany<{
				id: string;
				rated_person_id: string;
				eval_type: 'OER' | 'NCOER' | 'WOER';
				rating_period_end: string;
				workflow_status: string | null;
				archived_at?: string | null;
			}>(
				'rating_scheme_entries',
				actor.orgId,
				undefined,
				people ? { inFilters: { rated_person_id: people.map((person) => person.id) } } : undefined
			);
			const archived = toArchivedPersonIds(archivedIds);
			const names = new Map(references.map((person) => [person.id, personFullName(person)]));
			return rows
				.filter((row) => !row.archived_at && !isArchivedPerson(archived, row.rated_person_id))
				.map((row) => ({
					id: row.id,
					ratedPersonId: row.rated_person_id,
					...(names.has(row.rated_person_id) ? { ratedPersonName: names.get(row.rated_person_id) } : {}),
					evalType: row.eval_type,
					ratingPeriodEnd: row.rating_period_end,
					workflowStatus: parseWorkflowStatus(row.workflow_status)
				}));
		}
	};
}
