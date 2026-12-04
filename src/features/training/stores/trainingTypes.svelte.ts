import { defineStore } from '$lib/stores/core';
import type { Store } from '$lib/stores/core';
import { getCatalogUsage, putCatalogArchive, type CatalogUsage } from '$lib/stores/core/catalogArchive';
import type { TrainingType } from '$features/training/training.types';

interface TrainingTypeExtensions extends Record<string, unknown> {
	readonly active: TrainingType[];
	add: (data: Omit<TrainingType, 'id' | 'archivedAt'>) => Promise<TrainingType | null>;
	setArchived: (id: string, archived: boolean) => Promise<void>;
	loadUsage: () => Promise<CatalogUsage>;
}

function enhance(base: Store<TrainingType>): TrainingTypeExtensions {
	const active = $derived(base.items.filter((type) => !type.archivedAt));
	return {
		get active() {
			return active;
		},
		add: (data) => base.add({ ...data, archivedAt: null }),
		async setArchived(id, archived) {
			const archivedAt = await putCatalogArchive(base.orgId, 'training-types', id, archived);
			base.updateLocalWhere(
				(type) => type.id === id,
				(type) => ({ ...type, archivedAt })
			);
		},
		loadUsage: () => getCatalogUsage(base.orgId, 'training-types')
	};
}

export const trainingTypesStore = defineStore<TrainingType, TrainingTypeExtensions>(
	{ table: 'training_types', orderBy: [{ field: 'sortOrder' }] },
	enhance
);
