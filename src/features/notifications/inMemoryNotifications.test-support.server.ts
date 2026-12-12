import type { NotificationDeliveryPort, NotificationPayload } from './contracts';
import type { NotificationStore } from './contracts.server';

interface RecordedNotification {
	target: 'user' | 'admins';
	orgId: string | null;
	userId?: string;
	excludeUserId?: string | null;
	notification: NotificationPayload;
}

export function createTestNotificationPort(): NotificationDeliveryPort & {
	notifications: RecordedNotification[];
} {
	const notifications: RecordedNotification[] = [];
	return {
		notifications,
		async notifyUser(orgId: string | null, userId: string, notification: NotificationPayload): Promise<void> {
			notifications.push({ target: 'user', orgId, userId, notification });
		},
		async notifyAdmins(orgId: string, excludeUserId: string | null, notification: NotificationPayload): Promise<void> {
			notifications.push({ target: 'admins', orgId, excludeUserId, notification });
		}
	};
}

export function unavailableNotificationStore(): NotificationStore {
	const unavailable = async (): Promise<never> => {
		throw new Error('Bind the owned Notifications provider in this test context');
	};
	return {
		findNotification: unavailable,
		listOwn: unavailable,
		listOwnUnreadIds: unavailable,
		markRead: unavailable,
		deleteNotification: unavailable,
		deleteOwn: unavailable,
		countOwnUnread: unavailable,
		listOwnExportRows: unavailable
	};
}
