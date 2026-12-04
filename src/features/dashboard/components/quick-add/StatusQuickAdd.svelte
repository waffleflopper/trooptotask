<script lang="ts">
	import { onDestroy } from 'svelte';
	import { invalidate } from '$app/navigation';
	import { page } from '$app/state';
	import {
		loadAvailabilityModal,
		rereadCalendarRange,
		saveAvailabilityChange,
		type AvailabilityChange,
		type AvailabilityEditorRequest
	} from '$features/calendar';
	import type { SaveOutcome } from '$lib/stores/core';
	import { POLICY_ACTION_CATALOG } from '$lib/access/policyEvaluator';
	import { type QuickAddDialogProps } from '../../sections/dashboardSections';
	import { actionablePersonnel } from '../../sections/dashboardAccess';
	import QuickAddPersonPicker from './QuickAddPersonPicker.svelte';

	let { model, access, onClose }: QuickAddDialogProps = $props();

	const orgId = $derived(model.data.orgId);
	let editor = $state.raw<{
		AvailabilityModal: Awaited<ReturnType<typeof loadAvailabilityModal>>['default'];
		request: AvailabilityEditorRequest;
	} | null>(null);
	let saving = $state(false);
	let active = true;
	onDestroy(() => {
		active = false;
	});

	const people = $derived(
		actionablePersonnel(model.inputs.personnel, access, POLICY_ACTION_CATALOG.calendar.manageAvailability)
	);

	async function save(change: AvailabilityChange): Promise<SaveOutcome> {
		if (saving) return 'busy';
		saving = true;
		try {
			const pathname = page.url.pathname;
			const savingOrgId = orgId;
			return await saveAvailabilityChange(change, {
				orgId: savingOrgId,
				isCurrent: () => active,
				reread: (coverage) => rereadCalendarRange({ orgId: savingOrgId, coverage, isCurrent: () => active }),
				// The dialog closes on save; Undo stays good for as long as the reader is still on this dashboard.
				undo: {
					isCurrent: () => model.data.orgId === savingOrgId && page.url.pathname === pathname,
					onUndone: () => void invalidate('app:dashboard-data')
				}
			});
		} finally {
			if (active) saving = false;
		}
	}
</script>

{#if editor}
	<editor.AvailabilityModal
		request={editor.request}
		statusTypes={[...model.inputs.statusTypes]}
		existingEntries={[...model.inputs.availability]}
		{saving}
		onSave={save}
		{onClose}
	/>
{:else}
	<QuickAddPersonPicker
		title="Add status"
		description="Choose who the status is for. It starts today."
		{people}
		failureMessage="Could not open the status editor. Try again."
		onContinue={async (person) => {
			const { default: AvailabilityModal } = await loadAvailabilityModal();
			if (active)
				editor = {
					AvailabilityModal,
					request: { kind: 'create', person, startDate: model.today, endDate: model.today }
				};
		}}
		{onClose}
	/>
{/if}
