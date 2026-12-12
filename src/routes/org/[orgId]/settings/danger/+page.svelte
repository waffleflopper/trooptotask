<script lang="ts">
	import type { PageProps } from './$types';
	import { SettingsPageHeader } from '$features/organization';
	import DangerSettingsPage from '$features/organization/DangerSettingsPage.svelte';
	let { data, form }: PageProps = $props();
</script>

<SettingsPageHeader
	page="danger"
	subtitle="Changes here can’t be undone from inside TroopToTask. Each one asks you to type a name before it runs."
/>

{#key data.orgId}
	<DangerSettingsPage orgName={data.orgName} settings={data.dangerSettings} {form} />
{/key}
