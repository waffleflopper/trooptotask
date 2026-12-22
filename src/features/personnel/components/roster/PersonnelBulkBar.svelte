<script lang="ts">
	import { invalidate } from '$app/navigation';
	import ArchiveIcon from '@lucide/svelte/icons/archive';
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import DownloadIcon from '@lucide/svelte/icons/download';
	import EllipsisIcon from '@lucide/svelte/icons/ellipsis';
	import FolderInputIcon from '@lucide/svelte/icons/folder-input';
	import MessageSquarePlusIcon from '@lucide/svelte/icons/message-square-plus';
	import PencilLineIcon from '@lucide/svelte/icons/pencil-line';
	import SquareCheckIcon from '@lucide/svelte/icons/square-check';
	import XIcon from '@lucide/svelte/icons/x';
	import { Button } from '$lib/components/ui/button';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import { stillInOrganizationLifetime, settleOnlyWithinOrganizationLifetime } from '$lib/stores/core';
	import { toastStore, type ToastAction } from '$lib/stores/toast.svelte';
	import { reportClientFailure } from '$lib/stores/errorReportLedger';
	import type { PersonnelPageContext } from '../../contexts/PersonnelPageContext.svelte';
	import { PERSONNEL_ARCHIVE_BATCH_LIMIT, type PersonnelBulkField, type PersonnelFieldChange } from '../../contracts';
	import type { Personnel } from '../../personnel.types';
	import { personnelBulkFieldLabel } from '../../personnelFieldChange';
	import { rankOptionsFor } from '../../personnelDraft';
	import type { ComposerKind } from '../../rosterComposer';
	import { downloadRosterExport, rosterExportFilename, rosterExportRows } from '../../rosterExport';
	import { personnelStore } from '../../stores/personnel.svelte';
	import { ARCHIVE_UNDO_MS, archiveUndoAction } from '../../utils/archiveUndo';
	import {
		GroupChangeUnconfirmedError,
		moveGroupMembers,
		undoGroupMoves,
		type GroupMoveUndo
	} from '../../utils/moveGroupMembers';
	import { saveRosterField } from '../../rosterFieldSave';
	import { buildGroupTree } from '../../groupTree';

	interface Props {
		ctx: PersonnelPageContext;
		people: readonly Personnel[];
		hidden: { count: number; by: 'search' | 'filter' | 'search and filter' };
		/** Set while people the search and filter match are still unselected. */
		selectAll: { count: number } | null;
		onselectall: () => void;
		oncompose: (kind: ComposerKind) => void;
		onclear: () => void;
		onarchived: (result: { archivedIds: string[]; approvalRequestedIds: string[] }) => void;
		onrestored: (ids: string[]) => void;
		isCurrent: (orgId: string) => boolean;
	}

	let {
		ctx,
		people,
		hidden,
		selectAll,
		onselectall,
		oncompose,
		onclear,
		onarchived,
		onrestored,
		isCurrent: rosterIsCurrent
	}: Props = $props();

	let busy = $state(false);
	let confirmingArchive = $state(false);
	let fieldTargets = $state.raw<{ people: readonly Personnel[]; notEditable: number } | null>(null);

	const writable = $derived(people.filter((person) => ctx.canManagePersonnelRecord(person)));
	const exportable = $derived(people.filter((person) => ctx.canExportPersonnelRecord(person)));
	const archivable = $derived(people.filter((person) => ctx.canArchivePersonnelRecord(person)));
	const groupTree = $derived(buildGroupTree(ctx.groupOrder));
	const moveTargets = $derived([
		...groupTree.ordered.flatMap(({ id, name, level }) =>
			ctx.canManagePersonnelInGroup(id) ? [{ id, name, level, path: groupTree.label(id) }] : []
		),
		...(ctx.canManagePersonnelInGroup(null) ? [{ id: null, name: 'Unassigned', level: 0, path: 'Unassigned' }] : [])
	]);
	const indent = ['', 'pl-4', 'pl-8'];
	const groupNameOf = (id: string | null) => (id ? (groupTree.node(id)?.name ?? '') : '');

	const MOVE_UNDO_MS = 10_000;
	const count = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`;
	const skippedNote = (n: number) => (n > 0 ? ` · ${count(n)} skipped` : '');

	async function moveTo(target: { id: string | null; name: string; path: string }): Promise<void> {
		const orgId = ctx.orgId;
		const submitted = writable.map((person) => person.id);
		const selectedCount = people.length;
		const inLifetime = stillInOrganizationLifetime();
		const isCurrent = () => inLifetime() && rosterIsCurrent(orgId);
		busy = true;
		try {
			const result = await settleOnlyWithinOrganizationLifetime(
				moveGroupMembers(orgId, submitted, target.id),
				isCurrent
			);
			const previousGroup = result.previousGroupIds;
			const changed = new Set(previousGroup.keys());
			const shownGroup = new Map(
				result.movedIds.flatMap((id) => {
					const shown = personnelStore.getById(id)?.groupId ?? null;
					return changed.has(id) || shown !== target.id
						? [[id, changed.has(id) ? (previousGroup.get(id) ?? null) : shown]]
						: [];
				})
			);
			for (const [id, from] of shownGroup) ctx.peek.changed(id, { groupId: from }, { groupId: target.id });
			if (shownGroup.size) void ctx.signals.refresh([...shownGroup.keys()]);
			personnelStore.updateLocalWhere(
				(person) => shownGroup.has(person.id),
				(person) => ({ ...person, groupId: target.id, groupName: target.id ? target.name : '' })
			);
			// The message counts the people this request moved, the same people Undo puts back.
			const alreadyThere = result.movedIds.length - changed.size;
			const notes = `${alreadyThere > 0 && changed.size > 0 ? ` · ${alreadyThere} already there` : ''}${skippedNote(selectedCount - result.movedIds.length)}`;
			const message =
				changed.size === 0 && alreadyThere > 0
					? `${count(alreadyThere)} already in ${target.path}${notes}`
					: `Moved ${count(changed.size)} to ${target.path}${notes}`;
			if (changed.size === 0) toastStore.success(message);
			else
				toastStore.success(
					message,
					MOVE_UNDO_MS,
					undoMoveAction(
						orgId,
						[...previousGroup].map(([personnelId, from]) => ({
							personnelId,
							fromGroupId: target.id,
							toGroupId: from
						})),
						isCurrent
					)
				);
		} catch (caught) {
			if (isCurrent()) await reportGroupChangeFailure(caught, isCurrent, 'move');
		} finally {
			if (isCurrent()) busy = false;
		}
	}

	/**
	 * A Group change whose reply never came may have saved. Read the roster back so the page shows who is where,
	 * and a repeat counts only the people it changes. A refusal says why and changes nothing.
	 */
	async function reportGroupChangeFailure(
		caught: unknown,
		isCurrent: () => boolean,
		change: 'move' | 'undo'
	): Promise<void> {
		const message = caught instanceof Error ? caught.message : undefined;
		const refused = () =>
			change === 'move'
				? toastStore.error(message ?? 'Unable to move People.')
				: toastStore.error(
						'Undo did not go through',
						undefined,
						undefined,
						message ?? 'Nothing changed. Try again in a moment.'
					);
		if (!(caught instanceof GroupChangeUnconfirmedError)) return void refused();
		let refreshed = true;
		try {
			await invalidate('app:personnel-data');
		} catch {
			refreshed = false;
		}
		if (!isCurrent()) return;
		if (!refreshed) return void toastStore.error(caught.message);
		toastStore.error(
			change === 'move' ? "We couldn't confirm the move" : "We couldn't confirm the Undo",
			undefined,
			undefined,
			change === 'move'
				? 'The roster now shows who is in each Group. Select anyone who still needs to move and try again.'
				: 'The roster now shows who is in each Group.'
		);
	}

	function undoMoveAction(orgId: string, moves: GroupMoveUndo[], isCurrent: () => boolean): ToastAction {
		return {
			label: 'Undo',
			onClick: () => {
				if (!isCurrent()) return;
				void (async () => {
					try {
						const { restoredIds, changedIds } = await settleOnlyWithinOrganizationLifetime(
							undoGroupMoves(orgId, moves),
							isCurrent
						);
						const restored = new Set(restoredIds);
						const back = new Map(moves.map((move) => [move.personnelId, move]));
						for (const id of restored)
							ctx.peek.changed(id, { groupId: back.get(id)?.fromGroupId }, { groupId: back.get(id)?.toGroupId });
						if (restored.size) void ctx.signals.refresh(restoredIds);
						personnelStore.updateLocalWhere(
							(person) => restored.has(person.id),
							(person) => ({
								...person,
								groupId: back.get(person.id)?.toGroupId ?? null,
								groupName: groupNameOf(back.get(person.id)?.toGroupId ?? null)
							})
						);
						const left = changedIds.length;
						const note = left
							? `${count(left)} changed since and ${left === 1 ? 'was' : 'were'} left where they are`
							: undefined;
						if (restored.size) toastStore.success(`Moved ${count(restored.size)} back`, undefined, undefined, note);
						else toastStore.warning('Nothing was moved back', undefined, undefined, note);
					} catch (caught) {
						if (isCurrent()) await reportGroupChangeFailure(caught, isCurrent, 'undo');
					}
				})();
			}
		};
	}

	function setField(change: PersonnelFieldChange, ids: string[]) {
		const orgId = ctx.orgId;
		return saveRosterField(fieldTargets?.people ?? [], change, ids, {
			orgId,
			isCurrent: () => rosterIsCurrent(orgId),
			peek: ctx.peek,
			refreshSignals: (changedIds) => void ctx.signals.refresh(changedIds)
		});
	}

	function fieldSaved(summary: { field: PersonnelBulkField; updated: number; alreadySet: number }): void {
		const left = (fieldTargets?.notEditable ?? 0) + summary.alreadySet;
		fieldTargets = null;
		toastStore.success(
			`Updated ${personnelBulkFieldLabel(summary.field)} for ${count(summary.updated)}${skippedNote(left)}`
		);
	}

	async function exportSelected(): Promise<void> {
		const orgId = ctx.orgId;
		const inLifetime = stillInOrganizationLifetime();
		const isCurrent = () => inLifetime() && rosterIsCurrent(orgId);
		const rows = rosterExportRows(
			exportable,
			(person) => ctx.signalRow(person),
			ctx.signals.statusTypes,
			ctx.groupOrder
		);
		const filename = rosterExportFilename(ctx.orgUrlSegment, ctx.data.asOf);
		const skipped = people.length - exportable.length;
		const exportedCount = exportable.length;
		busy = true;
		try {
			await downloadRosterExport(filename, rows);
			if (isCurrent() && skipped > 0) toastStore.info(`Exported ${count(exportedCount)}${skippedNote(skipped)}`);
		} catch (err) {
			if (isCurrent()) {
				reportClientFailure(err);
				toastStore.error('The export could not be created. Try again.');
			}
		} finally {
			if (isCurrent()) busy = false;
		}
	}

	async function archiveSelected(): Promise<void> {
		const orgId = ctx.orgId;
		const ids = archivable.map((person) => person.id);
		const skipped = people.length - ids.length;
		if (ids.length > PERSONNEL_ARCHIVE_BATCH_LIMIT) {
			toastStore.error(
				`Archive at most ${PERSONNEL_ARCHIVE_BATCH_LIMIT} people at a time. Select fewer and try again.`
			);
			return;
		}
		const inLifetime = stillInOrganizationLifetime();
		const isCurrent = () => inLifetime() && rosterIsCurrent(orgId);
		busy = true;
		try {
			const { bulkArchivePersonnel } = await import('../../utils/bulkArchivePersonnel');
			if (!isCurrent()) return;
			const result = await bulkArchivePersonnel(orgId, ids);
			if (!isCurrent()) return;
			confirmingArchive = false;
			onarchived(result);

			if (result.undo) {
				const archived = result.archivedIds.length;
				const requested = result.approvalRequestedIds.length;
				toastStore.success(
					[
						archived > 0 && `${archived} personnel archived`,
						requested > 0 &&
							`${requested} archival ${requested === 1 ? 'request' : 'requests'} submitted for admin approval`
					]
						.filter(Boolean)
						.join(' · '),
					ARCHIVE_UNDO_MS,
					archiveUndoAction(orgId, result.undo, isCurrent, onrestored)
				);
			} else {
				if (result.archivedIds.length > 0) toastStore.success(`${result.archivedIds.length} personnel archived`);
				if (result.approvalRequestedIds.length > 0) {
					toastStore.info(`${result.approvalRequestedIds.length} archival requests submitted for admin approval.`);
				}
			}
			if (result.errors.length > 0) {
				toastStore.error(`${result.errors.length} personnel could not be archived. Retry the selected personnel.`);
			}
			if (skipped > 0) toastStore.info(`${count(skipped)} you cannot archive were skipped.`);
			if (result.archivedIds.length > 0 || result.approvalRequestedIds.length > 0) {
				try {
					await invalidate('app:personnel-data');
				} catch {
					if (isCurrent())
						toastStore.warning(
							'Archive results were saved, but the roster could not be refreshed. Refresh to check the latest roster.'
						);
				}
			}
		} catch {
			if (isCurrent()) {
				confirmingArchive = false;
				toastStore.error(
					'Archive results could not be confirmed. Refresh to check the roster, then retry the selected personnel if needed.'
				);
			}
		} finally {
			if (isCurrent()) busy = false;
		}
	}

	const archiveMessage = $derived(
		[
			`Archive ${archivable.length} personnel? They will leave active rosters, calendars, and reports. Records are not erased, and some archives may require approval.`,
			hidden.count > 0 &&
				`This includes ${count(hidden.count)} your ${hidden.by} ${hidden.by === 'search and filter' ? 'hide' : 'hides'}.`,
			people.length > archivable.length &&
				`${count(people.length - archivable.length)} you cannot archive will be skipped.`
		]
			.filter(Boolean)
			.join(' ')
	);
</script>

<div
	role="toolbar"
	aria-label="Selected people"
	data-roster-bulk-bar
	data-theme="dark"
	data-header-toolbar-fill
	class="flex h-13 max-w-full items-center gap-1.5 rounded-md border border-border pr-2 pl-4.5 shadow-xl short-touch:h-11 short-touch:gap-0 short-touch:in-data-[header-toolbar=line]:h-auto short-touch:in-data-[header-toolbar=line]:min-h-11 short-touch:in-data-[header-toolbar=line]:flex-wrap short-touch:rounded-none short-touch:border-0 short-touch:pr-1 short-touch:pl-3 short-touch:shadow-none @max-[60rem]/roster:h-auto @max-[60rem]/roster:flex-wrap @max-[60rem]/roster:gap-0 @max-[60rem]/roster:p-1 @max-[60rem]/roster:pl-3"
>
	<span
		class="pr-1.5 text-sm leading-4.5 font-semibold whitespace-nowrap short-touch:min-w-0 short-touch:truncate @max-[60rem]/roster:order-1 @max-[60rem]/roster:min-w-0 @max-[60rem]/roster:flex-1 @max-[60rem]/roster:leading-4 @max-[60rem]/roster:whitespace-normal"
		aria-live="polite"
	>
		{people.length} selected
		{#if hidden.count > 0}
			<span
				class="font-normal whitespace-nowrap text-muted-foreground @max-[60rem]/roster:block @max-[60rem]/roster:text-sm @max-[60rem]/roster:leading-4"
			>
				<span class="@max-[60rem]/roster:hidden" aria-hidden="true">·</span>
				{hidden.count} hidden
				<span class="@max-[60rem]/roster:sr-only">by {hidden.by}</span>
			</span>
		{/if}
	</span>
	{#if selectAll}
		<Button
			type="button"
			variant="ghost"
			size="sm"
			disabled={busy}
			aria-label="Select all {selectAll.count}"
			class="@max-[60rem]/roster:order-2"
			onclick={onselectall}
		>
			<span class="short-touch:hidden">Select all {selectAll.count}</span>
			<span class="hidden short-touch:inline" aria-hidden="true">All {selectAll.count}</span>
		</Button>
	{/if}
	<!-- A phone shows Clear in the top row, so its Tab stop comes before the actions. A wide bar has another at the far end. -->
	<Button
		type="button"
		variant="ghost"
		size="icon"
		class="@max-[60rem]/roster:order-3 @[60rem]/roster:hidden"
		aria-label="Clear selection"
		title="Clear selection (Esc)"
		onclick={onclear}
	>
		<XIcon class="text-muted-foreground short-touch:text-foreground" aria-hidden="true" />
	</Button>
	<span class="h-5.5 w-px shrink-0 bg-border short-touch:mx-1 @max-[60rem]/roster:hidden" aria-hidden="true"></span>
	<span class="hidden basis-full @max-[60rem]/roster:order-4 @max-[60rem]/roster:block" aria-hidden="true"></span>
	{#if writable.length > 0}
		<Button
			type="button"
			variant="accent"
			size="lg"
			disabled={busy}
			aria-label="Follow-up for each"
			title="Follow-up for each"
			class="short-touch:min-w-11 @max-[60rem]/roster:order-5 @max-[60rem]/roster:h-auto @max-[60rem]/roster:min-w-0 @max-[60rem]/roster:flex-1 @max-[60rem]/roster:flex-col"
			onclick={() => oncompose('follow-up')}
		>
			<SquareCheckIcon aria-hidden="true" />
			<span class="short-touch:hidden @max-[60rem]/roster:hidden" aria-hidden="true">Follow-up for each</span>
			<span class="text-xs short-touch:hidden @[60rem]/roster:hidden" aria-hidden="true">Follow-up</span>
		</Button>
		<Button
			type="button"
			variant="ghost"
			size="lg"
			disabled={busy}
			aria-label="Add note"
			title="Add note"
			class="short-touch:min-w-11 @max-[60rem]/roster:order-5 @max-[60rem]/roster:h-auto @max-[60rem]/roster:min-w-0 @max-[60rem]/roster:flex-1 @max-[60rem]/roster:flex-col"
			onclick={() => oncompose('note')}
		>
			<MessageSquarePlusIcon class="@[60rem]/roster:hidden" aria-hidden="true" />
			<span class="short-touch:hidden @max-[60rem]/roster:hidden" aria-hidden="true">Add note</span>
			<span class="text-xs short-touch:hidden @[60rem]/roster:hidden" aria-hidden="true">Note</span>
		</Button>
		<Button
			type="button"
			variant="ghost"
			size="lg"
			disabled={busy}
			aria-label="Set field…"
			title="Set field…"
			class="short-touch:min-w-11 @max-[60rem]/roster:order-5 @max-[60rem]/roster:h-auto @max-[60rem]/roster:min-w-0 @max-[60rem]/roster:flex-1 @max-[60rem]/roster:flex-col"
			onclick={() => (fieldTargets = { people: writable, notEditable: people.length - writable.length })}
		>
			<PencilLineIcon class="@[60rem]/roster:hidden" aria-hidden="true" />
			<span class="short-touch:hidden @max-[60rem]/roster:hidden" aria-hidden="true">Set field…</span>
			<span class="text-xs short-touch:hidden @[60rem]/roster:hidden" aria-hidden="true">Field</span>
		</Button>
		{#if moveTargets.length > 0}
			<DropdownMenu.Root>
				<DropdownMenu.Trigger disabled={busy}>
					{#snippet child({ props })}
						<Button
							{...props}
							type="button"
							variant="ghost"
							size="lg"
							aria-label="Move to Group"
							title="Move to Group"
							class="short-touch:min-w-11 @max-[60rem]/roster:order-5 @max-[60rem]/roster:h-auto @max-[60rem]/roster:min-w-0 @max-[60rem]/roster:flex-1 @max-[60rem]/roster:flex-col"
						>
							<FolderInputIcon class="@[60rem]/roster:hidden" aria-hidden="true" />
							<span class="short-touch:hidden @max-[60rem]/roster:hidden" aria-hidden="true">Move to Group</span>
							<span class="text-xs short-touch:hidden @[60rem]/roster:hidden" aria-hidden="true">Move</span>
							<ChevronDownIcon class="size-3 short-touch:hidden @max-[60rem]/roster:hidden" aria-hidden="true" />
						</Button>
					{/snippet}
				</DropdownMenu.Trigger>
				<DropdownMenu.Content side="top" align="start" class="max-h-80">
					<DropdownMenu.Label>Move {count(writable.length)} to</DropdownMenu.Label>
					{#each moveTargets as target (target.id ?? '')}
						<DropdownMenu.Item aria-label={target.path} onSelect={() => void moveTo(target)}>
							<span class={indent[target.level] ?? 'pl-10'}>{target.name}</span>
						</DropdownMenu.Item>
					{/each}
				</DropdownMenu.Content>
			</DropdownMenu.Root>
		{/if}
	{/if}
	{#if exportable.length > 0}
		<Button
			type="button"
			variant="ghost"
			size="lg"
			class="short-touch:hidden @max-[60rem]/roster:hidden"
			disabled={busy}
			title="Export"
			onclick={exportSelected}
		>
			Export
		</Button>
	{/if}
	{#if archivable.length > 0}
		<Button
			type="button"
			variant="ghost"
			size="lg"
			class="ml-2 short-touch:hidden @max-[60rem]/roster:hidden"
			disabled={busy}
			title="Archive…"
			onclick={() => (confirmingArchive = true)}
		>
			Archive…
		</Button>
	{/if}
	{#if exportable.length > 0 || archivable.length > 0}
		<DropdownMenu.Root>
			<DropdownMenu.Trigger disabled={busy}>
				{#snippet child({ props })}
					<Button
						{...props}
						type="button"
						variant="ghost"
						size="lg"
						aria-label="More actions"
						title="More actions"
						class="hidden short-touch:flex short-touch:min-w-11 @max-[60rem]/roster:order-5 @max-[60rem]/roster:flex @max-[60rem]/roster:h-auto @max-[60rem]/roster:min-w-0 @max-[60rem]/roster:flex-1 @max-[60rem]/roster:flex-col"
					>
						<EllipsisIcon aria-hidden="true" />
						<span class="text-xs short-touch:hidden">More</span>
					</Button>
				{/snippet}
			</DropdownMenu.Trigger>
			<DropdownMenu.Content side="top" align="end">
				{#if exportable.length > 0}
					<DropdownMenu.Item onSelect={() => void exportSelected()}>
						<DownloadIcon aria-hidden="true" />Export
					</DropdownMenu.Item>
				{/if}
				{#if archivable.length > 0}
					<DropdownMenu.Item onSelect={() => (confirmingArchive = true)}>
						<ArchiveIcon aria-hidden="true" />Archive…
					</DropdownMenu.Item>
				{/if}
			</DropdownMenu.Content>
		</DropdownMenu.Root>
	{/if}
	<!-- The wide bar's second Clear is after this line. On a phone's side the first one, in the top row, is the only one. -->
	<span class="h-5.5 w-px shrink-0 bg-border short-touch:hidden @max-[60rem]/roster:hidden" aria-hidden="true"></span>
	<Button
		type="button"
		variant="ghost"
		size="icon"
		class="hidden @[60rem]/roster:inline-flex"
		aria-label="Clear selection"
		title="Clear selection (Esc)"
		onclick={onclear}
	>
		<XIcon class="text-muted-foreground" aria-hidden="true" />
	</Button>
</div>

{#if confirmingArchive}
	{#await import('$lib/components/ui/confirm-dialog') then { ConfirmDialog }}
		<ConfirmDialog
			title="Archive Personnel"
			message={archiveMessage}
			confirmLabel="Archive"
			variant="default"
			loading={busy}
			onConfirm={archiveSelected}
			onCancel={() => (confirmingArchive = false)}
		/>
	{/await}
{/if}

{#if fieldTargets}
	{#await import('./PersonnelFieldDialog.svelte') then { default: PersonnelFieldDialog }}
		<PersonnelFieldDialog
			people={fieldTargets.people}
			notEditable={fieldTargets.notEditable}
			rankCodes={rankOptionsFor(ctx.data.rankCatalog ?? []).map((option) => option.value)}
			onsave={setField}
			ondone={fieldSaved}
			onclose={() => (fieldTargets = null)}
		/>
	{/await}
{/if}
