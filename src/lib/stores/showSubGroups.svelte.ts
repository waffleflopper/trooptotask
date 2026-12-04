import { getBrowserLocalStorage } from '$lib/utils/browserStorage';

const STORAGE_KEY = 't2t:show-sub-groups';

export class ShowSubGroupsPreference {
	#show = $state(true);
	readonly #storage: () => Storage | null;

	constructor(storage: () => Storage | null = getBrowserLocalStorage) {
		this.#storage = storage;
	}

	get current(): boolean {
		return this.#show;
	}

	init(): void {
		try {
			this.#show = this.#storage()?.getItem(STORAGE_KEY) !== 'false';
		} catch {
			this.#show = true;
		}
		this.#applyToDocument();
	}

	set(show: boolean): void {
		this.#show = show;
		this.#persist(show);
		this.#applyToDocument();
	}

	#persist(show: boolean): boolean {
		try {
			this.#storage()?.setItem(STORAGE_KEY, String(show));
			return true;
		} catch {
			return false;
		}
	}

	#applyToDocument(): void {
		if (typeof document !== 'undefined') {
			document.documentElement.toggleAttribute('data-sub-groups-hidden', !this.#show);
		}
	}
}

export const showSubGroups = new ShowSubGroupsPreference();

export function showSubGroupsToggle(preference: ShowSubGroupsPreference = showSubGroups) {
	return {
		kind: 'toggle' as const,
		id: 'show-sub-groups',
		label: 'Show sub-groups',
		pressed: preference.current,
		onPressedChange: (pressed: boolean) => preference.set(pressed)
	};
}
