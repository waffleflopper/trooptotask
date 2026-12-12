import type {
	TrainingCatalogPersistence,
	TrainingCompletionPersistence,
	TrainingOnboardingReferencesPort
} from '../contracts';
import { inMemoryPersonnelRows } from '$features/personnel/inMemoryPersonnelPorts.test-support.server';
import type { Row } from '$lib/server/adapters/test-support/inMemoryRows';
import type { FixtureRowStore } from '$lib/server/adapters/test-support/inMemoryRows.types';

export type TrainingTestOptions = {
	trainingCatalogFactory?: (store: FixtureRowStore, orgId: string) => TrainingCatalogPersistence;
	trainingCompletionsFactory?: (store: FixtureRowStore, orgId: string) => TrainingCompletionPersistence;
};

export function createTestTrainingPersistence(store: FixtureRowStore, orgId: string, options?: TrainingTestOptions) {
	async function unavailable(): Promise<never> {
		throw new Error('Bind the owned Training persistence provider in this test context');
	}
	return {
		trainingCatalog:
			options?.trainingCatalogFactory?.(store, orgId) ??
			({
				listTypes: unavailable,
				listViews: unavailable,
				listTypeLabels: unavailable,
				listRankApplicabilityReferences: unavailable,
				findTypeByName: unavailable,
				findTypeTiming: unavailable,
				listTypeImportReferences: unavailable,
				findTypeId: unavailable,
				setPersonExemption: unavailable,
				setTypeOrder: unavailable,
				createType: unavailable,
				patchType: unavailable,
				setTypeArchived: unavailable,
				countTypeRecords: unavailable,
				deleteType: unavailable,
				createView: unavailable,
				patchView: unavailable,
				deleteView: unavailable
			} satisfies TrainingCatalogPersistence),
		trainingCompletions:
			options?.trainingCompletionsFactory?.(store, orgId) ??
			({
				listCompletions: unavailable,
				listReadinessCompletions: unavailable,
				findResource: unavailable,
				findPair: unavailable,
				listPairReferences: unavailable,
				listPersonExportFacts: unavailable,
				listPersonCompletions: unavailable,
				listPersonHistory: unavailable,
				findEntry: unavailable,
				correctEntry: unavailable,
				createRecord: unavailable,
				patchRecord: unavailable,
				deleteRecord: unavailable,
				upsertCompleted: unavailable
			} satisfies TrainingCompletionPersistence)
	};
}

export function createInMemoryTrainingOnboardingReferencesPort(
	rawStore: FixtureRowStore
): TrainingOnboardingReferencesPort {
	return {
		async listTypes(actor) {
			const rows = await rawStore.findMany<Row>('training_types', actor.orgId, undefined, {
				orderBy: [
					{ column: 'sort_order', ascending: true },
					{ column: 'id', ascending: true }
				]
			});
			return rows.map((row) => ({
				id: row.id as string,
				name: row.name as string,
				...(row.archived_at ? { archivedAt: row.archived_at as string } : {})
			}));
		},
		async completedTypeIds({ auth: actor, disabledFeatures }, personnelIds, trainingTypeIds) {
			if (
				disabledFeatures.includes('training') ||
				personnelIds.length === 0 ||
				trainingTypeIds.length === 0 ||
				(actor.scopeSet.kind === 'groups' && actor.scopeSet.groupIds.length === 0)
			) {
				return new Map();
			}
			const [personnel, types] = await Promise.all([
				inMemoryPersonnelRows(rawStore, actor, 'all', personnelIds),
				rawStore.findMany<{ id: string }>('training_types', actor.orgId, undefined, {
					inFilters: { id: trainingTypeIds }
				})
			]);
			const inScopeIds = new Set(personnel.map((person) => person.id as string));
			const inScopeTypeIds = types.map((type) => type.id);
			if (inScopeIds.size === 0 || inScopeTypeIds.length === 0) return new Map();
			const records = await rawStore.findMany<{ personnel_id: string; training_type_id: string }>(
				'personnel_trainings',
				actor.orgId,
				undefined,
				{ inFilters: { personnel_id: [...inScopeIds], training_type_id: inScopeTypeIds } }
			);
			const completed = new Map<string, Set<string>>();
			for (const record of records) {
				const types = completed.get(record.personnel_id) ?? new Set<string>();
				types.add(record.training_type_id);
				completed.set(record.personnel_id, types);
			}
			return completed;
		}
	};
}
