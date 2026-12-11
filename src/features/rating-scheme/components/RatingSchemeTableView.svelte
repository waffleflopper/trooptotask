<script lang="ts">
	import { personFullName, personShortName } from '$lib/domain/personName';
	import type { PersonnelLookup } from '$features/personnel/contracts';
	import type { RatingDueStatus, RatingSchemeEntry, WorkflowStatus } from '../rating-scheme.types';
	import { getEntryDueLabel, getReportTypeLabel } from '../utils/ratingScheme';
	import { workflowStatusLabel } from '../utils/evaluationWorkflow';
	import { ratingDueTone } from '../utils/ratingDueTone';
	import { Badge } from '$lib/components/ui/badge';
	import { DataTable, eventStartedInInteractiveDescendant } from '$lib/components/ui/data-table';
	import type { ColumnDef } from '$lib/components/ui/data-table';
	import * as Table from '$lib/components/ui/table';
	import { formatDayMonthYear } from '$lib/utils/dates';
	import { cn } from '$lib/utils';

	interface Props {
		entries: RatingSchemeEntry[];
		personnel: PersonnelLookup[];
		warnings?: Map<string, string[]>;
		onEdit?: (entry: RatingSchemeEntry) => void;
	}

	let { entries, personnel, warnings = new Map(), onEdit }: Props = $props();

	const statusOrder: Record<RatingDueStatus, number> = {
		overdue: 0,
		'due-30': 1,
		'due-60': 2,
		current: 3,
		completed: 4
	};

	function getPersonName(id: string | null, name: string | null): string {
		if (id) {
			const p = personnel.find((p) => p.id === id);
			return p ? personShortName(p) : 'Unknown';
		}
		return name ?? '—';
	}

	function getRatedPerson(id: string): PersonnelLookup | undefined {
		return personnel.find((p) => p.id === id);
	}

	function getRatedPersonLabel(entry: RatingSchemeEntry): string {
		const p = getRatedPerson(entry.ratedPersonId);
		return p ? personFullName(p) : 'Unknown';
	}

	function getRatingEntryActionLabel(entry: RatingSchemeEntry): string {
		const person = getRatedPerson(entry.ratedPersonId);
		const label = person ? personFullName(person) : 'unknown rated individual';
		return `Edit rating entry for ${label}`;
	}

	function getWorkflowLabel(status: WorkflowStatus | null): string {
		return status ? workflowStatusLabel(status) : '—';
	}

	function dueLabel(entry: RatingSchemeEntry) {
		return getEntryDueLabel(entry);
	}

	const columns: ColumnDef<RatingSchemeEntry>[] = [
		{
			key: 'status',
			header: 'Status',
			value: (e) => dueLabel(e).text,
			compare: (a, b) =>
				statusOrder[dueLabel(a).status] - statusOrder[dueLabel(b).status] ||
				a.ratingPeriodEnd.localeCompare(b.ratingPeriodEnd)
		},
		{
			key: 'ratedIndividual',
			header: 'Rated Soldier',
			value: getRatedPersonLabel,
			compare: (a, b) => {
				const pa = getRatedPerson(a.ratedPersonId);
				const pb = getRatedPerson(b.ratedPersonId);
				return (
					(pa?.lastName ?? '').localeCompare(pb?.lastName ?? '') ||
					(pa?.firstName ?? '').localeCompare(pb?.firstName ?? '')
				);
			}
		},
		{
			key: 'eval',
			header: 'Evaluation',
			value: (e) => `${e.evalType} ${e.reportType ? getReportTypeLabel(e.reportType, e.evalType) : ''}`.trim()
		},
		{
			key: 'rater',
			header: 'Rater',
			value: (e) => getPersonName(e.raterPersonId, e.raterName)
		},
		{
			key: 'seniorRater',
			header: 'Senior Rater',
			value: (e) => getPersonName(e.seniorRaterPersonId, e.seniorRaterName)
		},
		{
			key: 'thruDate',
			header: 'Thru',
			value: (e) => e.ratingPeriodEnd,
			compare: (a, b) => a.ratingPeriodEnd.localeCompare(b.ratingPeriodEnd)
		},
		{
			key: 'workflow',
			header: 'Workflow',
			value: (e) => getWorkflowLabel(e.workflowStatus)
		}
	];

	function handleRowClick(event: MouseEvent, entry: RatingSchemeEntry): void {
		if (!onEdit || eventStartedInInteractiveDescendant(event)) return;
		onEdit(entry);
	}

	function handleRowKeydown(event: KeyboardEvent, entry: RatingSchemeEntry): void {
		if (!onEdit || (event.key !== 'Enter' && event.key !== ' ')) return;
		if (eventStartedInInteractiveDescendant(event)) return;
		event.preventDefault();
		onEdit(entry);
	}
</script>

{#snippet cell(entry: RatingSchemeEntry, column: ColumnDef<RatingSchemeEntry>)}
	{#if column.key === 'status'}
		{@const due = dueLabel(entry)}
		<span class={cn('pl-1 font-medium', ratingDueTone[due.status].text)}>{due.text}</span>
	{:else if column.key === 'ratedIndividual'}
		{String(column.value(entry))}
		{#each warnings.get(entry.id) ?? [] as warning (warning)}
			<span class="block max-w-72 text-xs whitespace-normal text-expiring-foreground">{warning}</span>
		{/each}
	{:else if column.key === 'eval'}
		<span class="inline-flex items-center gap-2">
			<Badge variant="outline">{entry.evalType}</Badge>
			{#if entry.reportType}
				<span class="text-muted-foreground">{getReportTypeLabel(entry.reportType, entry.evalType)}</span>
			{/if}
		</span>
	{:else if column.key === 'rater' || column.key === 'seniorRater'}
		{@const external =
			column.key === 'rater'
				? !entry.raterPersonId && !!entry.raterName
				: !entry.seniorRaterPersonId && !!entry.seniorRaterName}
		{String(column.value(entry))}
		{#if external}
			<span class="ml-1 text-xs text-muted-foreground">ext</span>
		{/if}
	{:else if column.key === 'thruDate'}
		<span class="tabular-nums">{formatDayMonthYear(entry.ratingPeriodEnd)}</span>
	{:else if column.key === 'workflow'}
		<span class={entry.workflowStatus ? undefined : 'text-muted-foreground'}
			>{getWorkflowLabel(entry.workflowStatus)}</span
		>
	{:else}
		{String(column.value(entry) ?? '')}
	{/if}
{/snippet}

<DataTable
	data={entries}
	{columns}
	emptyLevel={2}
	emptyMessage={onEdit
		? "No rating scheme entries yet. Click 'Add Entry' to get started."
		: 'No rating scheme entries yet.'}
	compact
	scrollRegionLabel="Rating scheme entries, scrollable"
	initialSortKey="ratedIndividual"
	initialSortDirection="asc"
>
	{#snippet row(entry, cols)}
		<Table.Row
			class={onEdit ? 'cursor-pointer' : undefined}
			data-rating-entry-id={entry.id}
			tabindex={onEdit ? 0 : undefined}
			aria-label={onEdit ? getRatingEntryActionLabel(entry) : undefined}
			onclick={onEdit ? (event) => handleRowClick(event, entry) : undefined}
			onkeydown={onEdit ? (event) => handleRowKeydown(event, entry) : undefined}
		>
			{#each cols as column, index (column.key)}
				<Table.Cell class="relative">
					{#if index === 0}
						<span
							class="absolute inset-y-0 left-0 w-0.75 {ratingDueTone[dueLabel(entry).status].rail}"
							aria-hidden="true"
						></span>
					{/if}
					{@render cell(entry, column)}
				</Table.Cell>
			{/each}
		</Table.Row>
	{/snippet}
</DataTable>
