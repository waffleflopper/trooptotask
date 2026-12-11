<script lang="ts" module>
	const TOTAL_ROW_ID = 'total';
	const TIER = { success: 'not-applicable', warning: 'caution', destructive: 'danger' } as const;
	const TONE = { success: 'good', warning: 'caution', destructive: 'danger' } as const;
</script>

<script lang="ts">
	import * as OperationalMatrix from '$lib/components/ui/operational-matrix';
	import type { OperationalMatrixColumn, OperationalMatrixRow } from '$lib/components/ui/operational-matrix';
	import * as ReadinessBand from '$lib/components/patterns/readiness-band/index.js';
	import { readinessBandTone } from '$lib/components/patterns/readiness-band/index.js';
	import { showSubGroups } from '$lib/stores/showSubGroups.svelte';
	import { formatDayMonth, formatWeekdayDayMonth } from '$lib/utils/dates';
	import { lowestCell } from '../../utils/availabilityBoard';
	import {
		readinessTone,
		type ForecastDay,
		type GroupReadinessResult,
		type ReadinessCell,
		type ReadinessGroupRow
	} from '../../utils/calendarReports';

	interface Props {
		readiness: GroupReadinessResult;
		days: ForecastDay[];
		selectedDate: string | null;
		onSelect: (date: string) => void;
	}

	let { readiness, days, selectedDate, onSelect }: Props = $props();

	type MatrixRow = OperationalMatrixRow & { source: ReadinessGroupRow; level: number; subGroupRow: boolean };

	const matrixRow = (source: ReadinessGroupRow, subGroupRow = false): MatrixRow => ({
		id: `row:${source.groupId}`,
		label: source.groupName,
		source,
		level: source.level,
		subGroupRow
	});
	const totalRow = $derived<MatrixRow>({
		id: TOTAL_ROW_ID,
		label: 'Total',
		source: { groupId: TOTAL_ROW_ID, groupName: 'Total', level: 0, subtotal: false, cells: days },
		level: 0,
		subGroupRow: false
	});
	const rows = $derived<MatrixRow[]>([
		...readiness.sets.flatMap((set) => [
			matrixRow(set.top),
			...(showSubGroups.current ? set.below.map((row) => matrixRow(row, true)) : [])
		]),
		totalRow
	]);
	const lowestColumn: OperationalMatrixColumn = { id: 'lowest', label: 'Lowest' };
	const columns = $derived<OperationalMatrixColumn[]>(
		readiness.dates.map((date) => ({ id: date, label: String(Number(date.slice(8))) }))
	);

	function peopleLabel(row: ReadinessGroupRow): string {
		const count = row.cells[0]?.totalPersonnel ?? 0;
		return `${count} ${count === 1 ? 'person' : 'people'}`;
	}

	function cellLabel(row: ReadinessGroupRow, cell: ReadinessCell): string {
		const where = `${row.groupName}, ${formatWeekdayDayMonth(cell.date)}`;
		const count = `${cell.availableCount} of ${cell.totalPersonnel} here`;
		return readinessTone(cell) === 'success'
			? `${where}: ${count}, 80% or more`
			: `${where}: ${count}, ${cell.availablePercent}%`;
	}
</script>

<OperationalMatrix.Root {rows} {columns} selectedCell={null}>
	<OperationalMatrix.Viewport ariaLabel="Group availability by day">
		<OperationalMatrix.Table ariaLabel="Group availability by day" class="min-w-max">
			<OperationalMatrix.Header>
				<OperationalMatrix.HeaderRow>
					<OperationalMatrix.CornerCell sticky class="w-28 min-w-28 sm:w-42.5 sm:min-w-42.5">
						Group
					</OperationalMatrix.CornerCell>
					<OperationalMatrix.ColumnHeader column={lowestColumn} class="w-16 min-w-16 sm:w-24 sm:min-w-24" />
					{#each columns as column (column.id)}
						<OperationalMatrix.ColumnHeader {column} aria-label={formatWeekdayDayMonth(column.id)}>
							<span class={column.id === selectedDate ? 'text-foreground' : undefined}>{column.label}</span>
						</OperationalMatrix.ColumnHeader>
					{/each}
				</OperationalMatrix.HeaderRow>
			</OperationalMatrix.Header>
			<OperationalMatrix.Body>
				{#each rows as row (row.id)}
					{@const total = row.id === TOTAL_ROW_ID}
					{@const lowest = lowestCell(row.source.cells)}
					<OperationalMatrix.Row {row} data-sub-group-row={row.subGroupRow || undefined}>
						<OperationalMatrix.RowHeader {row} sticky>
							<span class="block pl-(--row-indent)" style:--row-indent="{row.level}rem">
								<span class={['block font-body text-sm', total ? 'font-semibold' : 'font-medium']}>{row.label}</span>
								<span class="block font-mono text-xs text-muted-foreground">{peopleLabel(row.source)}</span>
							</span>
						</OperationalMatrix.RowHeader>
						<OperationalMatrix.Cell {row} column={lowestColumn} readOnly>
							{#if lowest}
								<span class="w-full px-1 text-right sm:px-2">
									<span class={['block font-heading text-xl font-bold', readinessBandTone[TONE[readinessTone(lowest)]]]}
										>{lowest.availablePercent}%</span
									>
									{#if readinessTone(lowest) !== 'success'}
										<span class="block font-mono text-xs text-muted-foreground uppercase"
											>{formatDayMonth(lowest.date)}</span
										>
									{/if}
								</span>
							{/if}
						</OperationalMatrix.Cell>
						{#each row.source.cells as cell, index (cell.date)}
							{@const tone = readinessTone(cell)}
							<OperationalMatrix.Cell
								{row}
								column={columns[index]}
								selected={cell.date === selectedDate}
								ariaLabel={cellLabel(row.source, cell)}
								onSelect={() => onSelect(cell.date)}
							>
								<span class="flex size-full items-center justify-center">
									<ReadinessBand.Cell
										palette="semantic"
										size="dense"
										tier={TIER[tone]}
										percent={cell.availablePercent}
										label={tone === 'success' ? '' : String(cell.availablePercent)}
									/>
								</span>
							</OperationalMatrix.Cell>
						{/each}
					</OperationalMatrix.Row>
				{/each}
			</OperationalMatrix.Body>
		</OperationalMatrix.Table>
	</OperationalMatrix.Viewport>
</OperationalMatrix.Root>
