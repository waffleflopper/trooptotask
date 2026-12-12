<script lang="ts">
	import AnnouncementBannersPage from '$features/platform-admin/components/announcements/AnnouncementBannersPage.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<AnnouncementBannersPage {data} {form} />
