<script lang="ts">
	import type { PageProps } from './$types';
	import { SettingsPageHeader } from '$features/organization';
	import GeneralSettingsPage from '$features/organization/GeneralSettingsPage.svelte';

	let { data, form }: PageProps = $props();

	const unit = $derived(data.orgName ?? 'the unit');
</script>

<SettingsPageHeader
	page="general"
	subtitle={`What ${unit} is called and where it lives. The name prints on every brief and roster; the address is in every bookmark your soldiers have saved.`}
/>

{#key data.orgId}
	<GeneralSettingsPage settings={data.generalSettings} {form} />
{/key}
