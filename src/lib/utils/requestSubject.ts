const LEGACY_ARCHIVE_PREFIX = 'Archive ';

/**
 * The person a personnel archive request is about. Rows written before the prefix was dropped store
 * "Archive SPC Doe, Jane"; the readers strip it so the verb is not said twice. Other request types
 * already store a plain noun phrase and pass through.
 */
export function requestSubject(resourceType: string | null | undefined, description: string): string {
	return resourceType === 'personnel' && description.startsWith(LEGACY_ARCHIVE_PREFIX)
		? description.slice(LEGACY_ARCHIVE_PREFIX.length)
		: description;
}
