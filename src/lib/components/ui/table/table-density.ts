import { getContext, setContext } from 'svelte';

export type TableDensity = 'default' | 'compact';

export const headPadding: Record<TableDensity, string> = {
	default: 'h-10 px-2',
	compact: 'h-8 px-2'
};

export const cellPadding: Record<TableDensity, string> = {
	default: 'p-2',
	compact: 'px-2 py-1.5'
};

const key = Symbol('table-density');

export function setTableDensity(density: () => TableDensity): void {
	setContext(key, density);
}

export function getTableDensity(): () => TableDensity {
	return getContext<(() => TableDensity) | undefined>(key) ?? (() => 'default');
}
