import { resolve } from '$app/paths';

export function mfaSetupHref(orgUrlSegment?: string): string {
	const next = orgUrlSegment ? `/org/${orgUrlSegment}/account/security` : '/account/security';
	return resolve(`/auth/mfa-setup?${new URLSearchParams({ next })}`);
}
