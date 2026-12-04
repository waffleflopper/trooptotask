import { error, json, type RequestEvent } from '@sveltejs/kit';
import {
	captureFailure,
	createSupabaseErrorRecordingStore,
	isClientReportLimited,
	type CaptureConfig
} from '$features/error-reporting/index.server';
import { clientErrorReportSchema } from '$features/error-reporting/contracts';
import type { DurableRateLimitStore } from '$lib/access/index.server';
import { requireActiveOrganization } from '$features/organization/index.server';
import { getAdminClient } from '$lib/server/supabase';
import { issueMessage } from '$lib/utils/inputSchemas';
import { readJsonBody, rethrowOrWrap } from './httpAdapter';

const KNOWN_ROUTE_IDS = new Set(__APP_ROUTE_IDS__);

export async function receiveClientErrorReport(
	event: Pick<RequestEvent, 'locals' | 'params' | 'request'>,
	scope: 'account' | 'organization',
	rateLimitStore?: DurableRateLimitStore
): Promise<Response> {
	const actor = event.locals.actor;
	if (!actor) error(401, 'Authentication required');

	const limited = await isClientReportLimited({ userId: actor.userId, store: rateLimitStore }).catch(() =>
		error(503, 'Report could not be stored')
	);
	if (limited) return new Response(null, { status: 204 });

	const body = await readJsonBody(event).catch(rethrowOrWrap);
	const parsed = clientErrorReportSchema.safeParse(body);
	if (!parsed.success) error(400, issueMessage(parsed.error));
	const report = parsed.data;
	if (report.routeId !== null && !KNOWN_ROUTE_IDS.has(report.routeId)) error(400, 'Invalid route');

	let organizationId: string | null = null;
	try {
		if (scope === 'organization') {
			organizationId = (await requireActiveOrganization(event.locals, event.params.orgId as string)).id;
		}
	} catch (cause) {
		rethrowOrWrap(cause);
	}

	const config: CaptureConfig = {
		record: (occurrence) => createSupabaseErrorRecordingStore(getAdminClient).record(occurrence),
		routeId: report.routeId,
		method: report.method ?? null,
		userId: () => actor.userId,
		organizationId: async () => organizationId
	};
	const { reference, recorded } = captureFailure(config, {
		failure: { name: report.name, message: report.message },
		origin: 'client_reported',
		kind: report.kind,
		status: report.status ?? null
	});
	if (!(await recorded)) error(503, 'Report could not be stored');
	return json({ reference });
}
