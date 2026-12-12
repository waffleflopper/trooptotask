<script lang="ts">
	import WhatsNewPage from '$features/platform-admin/components/announcements/WhatsNewPage.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<WhatsNewPage {data} {form} />
