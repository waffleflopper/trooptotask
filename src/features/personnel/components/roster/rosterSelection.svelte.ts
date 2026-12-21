import { SvelteSet } from 'svelte/reactivity';

export type CheckState = 'none' | 'some' | 'all';

export class RosterSelection {
	readonly #ids = new SvelteSet<string>();
	#anchor: string | null = null;

	has(id: string): boolean {
		return this.#ids.has(id);
	}

	get size(): number {
		return this.#ids.size;
	}

	set(id: string, selected: boolean, rangeOrder?: readonly string[]): void {
		const from = this.#anchor && rangeOrder ? rangeOrder.indexOf(this.#anchor) : -1;
		const to = rangeOrder?.indexOf(id) ?? -1;
		const range =
			rangeOrder && from >= 0 && to >= 0 ? rangeOrder.slice(Math.min(from, to), Math.max(from, to) + 1) : [id];
		for (const each of range) this.#write(each, selected);
		this.#anchor = id;
	}

	toggle(id: string): void {
		this.set(id, !this.#ids.has(id));
	}

	state(ids: readonly string[]): CheckState {
		const selected = ids.filter((id) => this.#ids.has(id)).length;
		if (selected === 0) return 'none';
		return selected === ids.length ? 'all' : 'some';
	}

	setAll(ids: readonly string[], selected: boolean): void {
		for (const id of ids) this.#write(id, selected);
	}

	/** Selects exactly these people, dropping anyone selected who is not in the list. */
	only(ids: readonly string[]): void {
		this.#ids.clear();
		this.#anchor = null;
		for (const id of ids) this.#ids.add(id);
	}

	remove(ids: Iterable<string>): void {
		for (const id of ids) this.#ids.delete(id);
	}

	clear(): void {
		this.#ids.clear();
		this.#anchor = null;
	}

	#write(id: string, selected: boolean): void {
		if (selected) this.#ids.add(id);
		else this.#ids.delete(id);
	}
}
