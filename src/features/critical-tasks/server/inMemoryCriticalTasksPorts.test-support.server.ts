import type {
	CriticalTaskCompletionPersistence,
	CriticalTaskLibraryPersistence,
	CriticalTasksReadModelPort
} from '../contracts';

export function unavailableCriticalTaskLibrary(): CriticalTaskLibraryPersistence {
	async function unavailable(): Promise<never> {
		throw new Error('Bind the owned Critical Tasks library in this test context');
	}
	return {
		listCatalog: unavailable,
		listImportCandidates: unavailable,
		listReferenced: unavailable,
		findReference: unavailable,
		create: unavailable,
		importMany: unavailable,
		update: unavailable,
		reorder: unavailable
	};
}

export function unavailableCriticalTaskCompletions(): CriticalTaskCompletionPersistence {
	async function unavailable(): Promise<never> {
		throw new Error('Bind the owned Critical Tasks completions in this test context');
	}
	return {
		listHistory: unavailable,
		listReadinessHistory: unavailable,
		listReportHistory: unavailable,
		listImportHistory: unavailable,
		findReference: unavailable,
		create: unavailable,
		importMany: unavailable,
		update: unavailable,
		delete: unavailable
	};
}

export function unavailableCriticalTasksReadModel(): CriticalTasksReadModelPort {
	return {
		async findLatestCompletions() {
			throw new Error('Bind the owned Critical Tasks read model in this test context');
		}
	};
}
