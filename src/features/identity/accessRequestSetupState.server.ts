import type {
	AccessRequestSetupLink,
	AccessRequestAuthEmailOutbox,
	AccessRequestSetupState,
	AccessRequestStatus
} from './contracts';
export type { AccessRequestSetupLink, AccessRequestAuthEmailOutbox } from './contracts';

export const ACCOUNT_SETUP_RECOVERY_LINK_LABEL = "Didn't get your setup link?";

type SetupLinkFacts = Pick<
	AccessRequestSetupLink,
	'id' | 'created_at' | 'expires_at' | 'claimed_at' | 'failed_at' | 'used_at' | 'revoked_at'
>;
type SetupDeliveryFacts = Pick<AccessRequestAuthEmailOutbox, 'setup_link_id' | 'created_at'> & { status: string };

export interface AccessRequestSetupStateSource {
	status: AccessRequestStatus;
	setup_completed_at: string | null;
	account_setup_links: SetupLinkFacts | SetupLinkFacts[] | null;
	auth_email_outbox: SetupDeliveryFacts | SetupDeliveryFacts[] | null;
}

function newestFirst<Row extends { created_at: string }>(rows: Row | Row[] | null): Row[] {
	if (!rows) return [];
	const normalized = Array.isArray(rows) ? rows : [rows];
	return normalized.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
}

export const normalizeAccessRequestSetupLinks = newestFirst;
export const normalizeAccessRequestSetupDeliveries = newestFirst;

export function findLatestAccessRequestSetupDelivery<Delivery extends { setup_link_id: string }>(
	links: Pick<AccessRequestSetupLink, 'id'>[],
	deliveries: Delivery[]
): Delivery | null {
	const latestLink = links[0] ?? null;
	if (!latestLink) return deliveries[0] ?? null;
	return deliveries.find((delivery) => delivery.setup_link_id === latestLink.id) ?? null;
}

export function classifyAccessRequestSetupState(input: {
	status: AccessRequestStatus;
	setupCompletedAt: string | null;
	latestLink: SetupLinkFacts | null;
	latestDelivery: { status: string } | null;
	now: Date;
}): AccessRequestSetupState {
	const { latestLink, latestDelivery } = input;

	if (input.setupCompletedAt || latestLink?.used_at) return 'completed';
	if (input.status === 'rescinded') return 'rescinded';
	if (!latestLink) return 'not_sent';
	if (latestLink.failed_at) return 'failed';
	if (latestLink.claimed_at) return 'claimed';
	if (new Date(latestLink.expires_at) <= input.now) return 'expired';
	if (latestLink.revoked_at) return 'replaced';
	if (!latestDelivery) return 'pending';
	if (latestDelivery.status === 'failed') return 'delivery_failed';
	if (latestDelivery.status === 'pending') return 'delivery_pending';

	return 'pending';
}

export function isSetupGrantWithdrawn(request: {
	status: AccessRequestStatus;
	setupCompletedAt: Date | string | null;
	setupGrantLive: boolean;
}): boolean {
	return request.status === 'approved' && !request.setupCompletedAt && !request.setupGrantLive;
}

export function resolveAccessRequestSetupState(
	source: AccessRequestSetupStateSource,
	now: Date
): AccessRequestSetupState {
	const links = normalizeAccessRequestSetupLinks(source.account_setup_links);
	const deliveries = normalizeAccessRequestSetupDeliveries(source.auth_email_outbox);

	return classifyAccessRequestSetupState({
		status: source.status,
		setupCompletedAt: source.setup_completed_at,
		latestLink: links[0] ?? null,
		latestDelivery: findLatestAccessRequestSetupDelivery(links, deliveries),
		now
	});
}
