const LEGACY_ARCHIVE_PREFIX = 'Archive ';

export function requestSubject(resourceType: string | null | undefined, description: string): string {
	return resourceType === 'personnel' && description.startsWith(LEGACY_ARCHIVE_PREFIX)
		? description.slice(LEGACY_ARCHIVE_PREFIX.length)
		: description;
}
