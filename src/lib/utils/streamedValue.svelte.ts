import { untrack } from 'svelte';

export type StreamedState<T> =
	| { state: 'pending' }
	| { state: 'ready'; value: T }
	| { state: 'failed' }
	| { state: 'absent' };

export class StreamedValue<T> {
	current = $state<StreamedState<T>>({ state: 'pending' });

	constructor(source: () => Promise<T> | null) {
		// Effects do not run during server rendering, so an absent source is known before the first paint.
		if (source() === null) this.current = { state: 'absent' };
		$effect.pre(() => {
			const promise = source();
			if (!promise) {
				this.current = { state: 'absent' };
				return;
			}
			if (untrack(() => this.current.state) === 'absent') this.current = { state: 'pending' };
			let live = true;
			promise.then(
				(value) => {
					if (live) this.current = { state: 'ready', value };
				},
				() => {
					if (live) this.current = { state: 'failed' };
				}
			);
			return () => {
				live = false;
			};
		});
	}
}
