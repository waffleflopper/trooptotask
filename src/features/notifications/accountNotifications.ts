export function notificationHref(link: string, orgUrlSegment: string): `/org/${string}` {
	return (link.startsWith('/account/') ? `/org/${orgUrlSegment}${link}` : link) as `/org/${string}`;
}

export const ACCOUNT_NOTIFICATIONS_DEPENDENCY = 'app:account-notifications';
