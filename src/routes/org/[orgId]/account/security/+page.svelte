<script lang="ts">
	import SecurityPage from '$features/identity/SecurityPage.svelte';
	import { mfaSetupHref } from '$features/identity';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<SecurityPage
	security={{ hasMFA: data.hasMFA, currentEmail: data.currentEmail, pendingEmail: data.pendingEmail }}
	passwordCompletion={data.passwordCompletion}
	passkeys={data.passkeys}
	{form}
	mfaSetupHref={mfaSetupHref(data.shell.org.urlSegment)}
/>
