import Root from './matrix-root.svelte';
import Viewport from './matrix-viewport.svelte';
import Table from './matrix-table.svelte';
import Header from './matrix-header.svelte';
import HeaderRow from './matrix-header-row.svelte';
import ColumnGroup from './matrix-column-group.svelte';
import ColumnHeader from './matrix-column-header.svelte';
import CornerCell from './matrix-corner-cell.svelte';
import Body from './matrix-body.svelte';
import RowGroup from './matrix-row-group.svelte';
import Row from './matrix-row.svelte';
import RowHeader from './matrix-row-header.svelte';
import Cell from './matrix-cell.svelte';

export type {
	OperationalMatrixCellIdentity,
	OperationalMatrixCellSelection,
	OperationalMatrixColumn,
	OperationalMatrixRow,
	OperationalMatrixRowGroup,
	OperationalMatrixSelectHandler
} from './matrix-types.js';
export {
	anchorAt,
	buildVirtualMatrixWindow,
	scrollTopAt,
	type ScrollAnchor,
	type PositionedVirtualMatrixItem,
	type VirtualMatrixItem,
	type VirtualMatrixWindow
} from './matrix-virtual-rows.js';

export {
	Root,
	Viewport,
	Table,
	Header,
	HeaderRow,
	ColumnGroup,
	ColumnHeader,
	CornerCell,
	Body,
	RowGroup,
	Row,
	RowHeader,
	Cell,
	Root as OperationalMatrix,
	Viewport as OperationalMatrixViewport,
	Table as OperationalMatrixTable,
	Header as OperationalMatrixHeader,
	HeaderRow as OperationalMatrixHeaderRow,
	ColumnGroup as OperationalMatrixColumnGroup,
	ColumnHeader as OperationalMatrixColumnHeader,
	CornerCell as OperationalMatrixCornerCell,
	Body as OperationalMatrixBody,
	RowHeader as OperationalMatrixRowHeader,
	Cell as OperationalMatrixCell
};
