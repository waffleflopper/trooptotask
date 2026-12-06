import { tick } from 'svelte';
import { vi } from 'vitest';

type Observer = { callback: ResizeObserverCallback; targets: Set<Element> };

export type ToolbarWidths = {
	layOut(row: number, control?: number): Promise<void>;
	foldAll(): Promise<void>;
};

/** Stubs `ResizeObserver` before a toolbar mounts, because happy-dom never measures anything. */
export function stubToolbarWidths(): ToolbarWidths {
	const observers = new Set<Observer>();
	vi.stubGlobal(
		'ResizeObserver',
		class {
			#observer: Observer;
			constructor(callback: ResizeObserverCallback) {
				this.#observer = { callback, targets: new Set() };
				observers.add(this.#observer);
			}
			observe(target: Element) {
				this.#observer.targets.add(target);
			}
			unobserve(target: Element) {
				this.#observer.targets.delete(target);
			}
			disconnect() {
				observers.delete(this.#observer);
			}
		}
	);

	async function layOut(row: number, control = 40): Promise<void> {
		for (const { callback, targets } of observers) {
			const entries = [...targets].map((target) => {
				const box = [{ inlineSize: target.hasAttribute('data-toolbar-row') ? row : control, blockSize: 32 }];
				return { target, borderBoxSize: box, contentBoxSize: box };
			});
			callback(entries as unknown as ResizeObserverEntry[], {} as ResizeObserver);
		}
		await tick();
	}

	return { layOut, foldAll: () => layOut(1) };
}
