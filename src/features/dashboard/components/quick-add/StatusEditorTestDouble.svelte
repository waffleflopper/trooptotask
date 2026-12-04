<script lang="ts">
	import type { AvailabilityChange, AvailabilityEditorRequest } from '$features/calendar';

	let { request, onSave }: { request: AvailabilityEditorRequest; onSave: (change: AvailabilityChange) => unknown } =
		$props();
</script>

<button
	type="button"
	onclick={() =>
		request.kind === 'create' &&
		onSave({
			kind: 'create',
			record: {
				personnelId: request.person.id,
				statusTypeId: 'leave',
				startDate: request.startDate,
				endDate: request.endDate,
				note: null
			}
		} as AvailabilityChange)}>Save status</button
>
