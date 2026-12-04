export interface SettledRead<T> {
	source: object;
	group: string;
	value: T;
}

export function settleRead<T>(read: () => { source: object; group: string; promise: Promise<T> }) {
	let settled = $state.raw<SettledRead<T> | null>(null);
	$effect(() => {
		const { source, group, promise } = read();
		let current = true;
		void promise.then((value) => {
			if (current) settled = { source, group, value };
		});
		return () => {
			current = false;
		};
	});
	return {
		get settled() {
			return settled;
		}
	};
}
