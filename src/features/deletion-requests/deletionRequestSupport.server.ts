import { noteServerFailure } from '$features/error-reporting/index.server';
import type { DeletionRequestResourceType } from './contracts';

export const TABLE = 'deletion_requests';
export const AUDIT_RESOURCE = 'deletion_request';

export function fireAndForgetNotification(send: () => Promise<void>): void {
	const deliver = async () => send();
	void deliver().catch((failure: unknown) => {
		noteServerFailure({ failure, kind: 'server_exception', status: null });
	});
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
