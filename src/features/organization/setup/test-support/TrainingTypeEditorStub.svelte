<script lang="ts">
	let { typeId }: { typeId: string | null } = $props();
</script>

<div hidden data-type-id={typeId}></div>
