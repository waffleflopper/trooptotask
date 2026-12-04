import { createContext, type Component } from 'svelte';
import type { ClientAccess } from '$lib/access/clientAccess';
import type { SetupBranch } from './branch';

export interface SetupTrainingSuggestion {
	id: string;
	name: string;
	expirationMonths: number;
}

export interface SetupTrainingType {
	id: string;
	name: string;
	expirationMonths: number | null;
	archivedAt: string | null;
}

export interface SetupTrainingTypeCatalog {
	readonly trainingTypes: readonly SetupTrainingType[];
}

export interface SetupTrainingTypeEditor<Catalog extends SetupTrainingTypeCatalog = SetupTrainingTypeCatalog> {
	load(): Promise<Catalog>;
	Editor: Component<{
		catalog: Catalog;
		typeId: string | null;
		onChanged(): void;
		onClose(): void;
	}>;
}

export function setupTrainingTypeEditor<Catalog extends SetupTrainingTypeCatalog>(
	editor: SetupTrainingTypeEditor<Catalog>
): SetupTrainingTypeEditor {
	return editor as unknown as SetupTrainingTypeEditor;
}

export interface SetupStepSupport {
	access: ClientAccess;
	trainingSuggestions(branch: SetupBranch | null): readonly SetupTrainingSuggestion[];
	trainingTypes: SetupTrainingTypeEditor;
}

export const [getSetupStepSupport, setSetupStepSupport] = createContext<SetupStepSupport>();

type FailedItem = { name: string; message: string };

export interface SetupCalendarSuggestionsResult {
	created: { id: string; name: string }[];
	skipped: { id: string; name: string }[];
	failed: FailedItem[];
	statusTypes: unknown[];
	assignmentTypes: unknown[];
}

export interface SetupTrainingSuggestionsResult {
	failed: FailedItem[];
	trainingTypes: SetupTrainingType[];
}

export interface SetupStarterPackResult {
	failed: FailedItem[];
}
