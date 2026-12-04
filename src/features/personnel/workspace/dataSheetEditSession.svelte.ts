import { getContext, setContext } from 'svelte';
import type { DataSheetDraft } from './dataSheetDraft.svelte';

interface DataSheetEditHandlers {
	save: () => Promise<void>;
	cancel: () => void;
}

export class DataSheetEditSession {
	#attached = $state.raw<{ draft: DataSheetDraft; handlers: DataSheetEditHandlers } | null>(null);

	get changeCount(): number {
		return this.#attached?.draft.changeCount ?? 0;
	}

	get saving(): boolean {
		return this.#attached?.draft.saving ?? false;
	}

	get formError(): string {
		return this.#attached?.draft.formError ?? '';
	}

	get ready(): boolean {
		return this.#attached !== null;
	}

	save = (): Promise<void> => this.#attached?.handlers.save() ?? Promise.resolve();

	cancel = (): void => this.#attached?.handlers.cancel();

	attach = (draft: DataSheetDraft, handlers: DataSheetEditHandlers): (() => void) => {
		const attached = { draft, handlers };
		this.#attached = attached;
		return () => {
			if (this.#attached === attached) this.#attached = null;
		};
	};
}

const CONTEXT_KEY = Symbol('data-sheet-edit-session');

export function provideDataSheetEditSession(): DataSheetEditSession {
	const session = new DataSheetEditSession();
	setContext(CONTEXT_KEY, session);
	return session;
}

export function getDataSheetEditSession(): DataSheetEditSession {
	const session = getContext<DataSheetEditSession | undefined>(CONTEXT_KEY);
	if (!session) throw new Error('The Data sheet edit session is provided by the personnel detail layout.');
	return session;
}
