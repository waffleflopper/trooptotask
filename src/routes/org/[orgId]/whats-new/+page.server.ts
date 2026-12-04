import type { PageServerLoad } from './$types';
import { readPublishedWhatsNew } from '$features/platform-admin/index.server';
import { sanitizeErrorForLog } from '$lib/utils/logSanitize';

const ENTRY_LIMIT = 200;

export const load: PageServerLoad = (event) => ({
	entries: readPublishedWhatsNew(event, ENTRY_LIMIT).then(
		(entries) => ({ status: 'loaded' as const, entries }),
		(cause) => {
			console.error('[whats-new] Failed to load entries:', sanitizeErrorForLog(cause));
			return { status: 'failed' as const };
		}
	)
});
