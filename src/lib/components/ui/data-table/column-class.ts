import { cn } from '$lib/utils.js';
import type { ColumnDef } from './types.js';

const HIDDEN_BELOW = {
	md: 'max-md:hidden!',
	'@3xl': '@max-3xl/data-table:hidden!',
	'@xl': '@max-xl/data-table:hidden!'
} as const;

export function columnCellClass(column: Pick<ColumnDef<never>, 'align' | 'hiddenBelow' | 'hidden'>): string {
	return cn(
		column.align === 'center' && 'text-center',
		column.align === 'right' && 'text-right',
		[column.hiddenBelow].flat().map((below) => below && HIDDEN_BELOW[below]),
		column.hidden && 'hidden!'
	);
}
