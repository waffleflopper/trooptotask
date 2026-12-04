import type { DeletionRequestResourceType } from './contracts';

export const TABLE = 'deletion_requests';
export const AUDIT_RESOURCE = 'deletion_request';

export function fireAndForgetNotification(send: () => Promise<void>): void {
	void Promise.resolve()
		.then(send)
		.catch(() => undefined);
}

export function isSupportedResourceType(resourceType: string): resourceType is DeletionRequestResourceType {
	return (
		resourceType === 'personnel' ||
		resourceType === 'counseling_record' ||
		resourceType === 'training_type' ||
		resourceType === 'personnel_training' ||
		resourceType === 'rating_scheme_entry'
	);
}
