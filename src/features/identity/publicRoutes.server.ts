const PUBLIC_ROUTE_PREFIXES = [
	'/',
	'/auth',
	'/api/auth/mfa/status',
	'/api/auth/update-password',
	'/api/auth/mfa/verify',
	'/api/auth/passkey/sign-in',
	'/api/access-requests',
	'/about',
	'/security',
	'/terms',
	'/privacy'
];

const PUBLIC_EXACT_ROUTES = new Set([
	'/api/webhooks/resend',
	'/api/cleanup-old-data',
	'/api/cleanup-archived-records',
	'/api/cleanup-expired-onboardings',
	'/api/cleanup-account-setup-links'
]);

export function isPublicRoute(pathname: string): boolean {
	return (
		PUBLIC_EXACT_ROUTES.has(pathname) ||
		PUBLIC_ROUTE_PREFIXES.some((route) => pathname === route || pathname.startsWith(route + '/'))
	);
}
