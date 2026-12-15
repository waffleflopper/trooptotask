import { z } from 'zod';
import type { SupabaseClient } from '$lib/server/database';
import {
	ERROR_GROUP_STATUSES,
	ERROR_KINDS,
	ERROR_ORIGINS,
	type ErrorGroupPage,
	type ErrorGroupStatus
} from '../contracts';
import type { StoredErrorOccurrence } from './errorCapture.server';

export interface ErrorRecordingStore {
	record(occurrence: StoredErrorOccurrence): Promise<void>;
}

export interface ErrorReferenceStore {
	isOwnedBy(input: { reference: string; userId: string }): Promise<boolean>;
}

export interface ErrorGroupReader {
	list(input: { status: ErrorGroupStatus; limit: number; offset: number }): Promise<ErrorGroupPage>;
}

export type ResolveErrorGroupResult = { status: 'resolved'; resolvedAt: string } | { status: 'not_open' };

export interface ErrorGroupResolver {
	resolve(input: { groupId: string; actorUserId: string }): Promise<ResolveErrorGroupResult>;
	reopen(input: { groupId: string; actorUserId: string; resolvedAt: string }): Promise<void>;
}

/** The generated RPC types mark every argument non-null although the function accepts NULL for these. */
function orNull<T>(value: T | null | undefined): T {
	return (value ?? null) as T;
}

export function createSupabaseErrorRecordingStore(getClient: () => SupabaseClient): ErrorRecordingStore {
	return {
		async record(occurrence) {
			const { error } = await getClient().rpc('record_platform_error', {
				p_reference: occurrence.reference,
				p_fingerprint: occurrence.fingerprint,
				p_origin: occurrence.origin,
				p_kind: occurrence.kind,
				p_name: occurrence.name,
				p_code: orNull(occurrence.code),
				p_message: occurrence.message,
				p_route_id: orNull(occurrence.routeId),
				p_method: orNull(occurrence.method),
				p_http_status: orNull(occurrence.httpStatus),
				p_user_id: orNull(occurrence.userId),
				p_organization_id: orNull(occurrence.organizationId)
			});
			if (error) throw new Error('Failed to record error', { cause: error });
		}
	};
}

export function createSupabaseErrorReferenceStore(getClient: () => SupabaseClient): ErrorReferenceStore {
	return {
		async isOwnedBy({ reference, userId }) {
			const { data, error } = await getClient()
				.from('platform_error_occurrences')
				.select('id')
				.eq('id', reference)
				.eq('user_id', userId)
				.maybeSingle();
			if (error) throw new Error('Failed to read error reference', { cause: error });
			return data !== null;
		}
	};
}

const errorGroupRowsSchema = z.array(
	z.object({
		id: z.string(),
		origin: z.enum(ERROR_ORIGINS),
		kind: z.enum(ERROR_KINDS),
		name: z.string(),
		code: z.string().nullable(),
		message: z.string(),
		route_id: z.string().nullable(),
		method: z.string().nullable(),
		status: z.enum(ERROR_GROUP_STATUSES),
		first_seen_at: z.string(),
		last_seen_at: z.string(),
		resolved_at: z.string().nullable(),
		occurrence_count: z.number(),
		affected_users: z.number(),
		reports: z.array(z.object({ id: z.string(), category: z.string(), createdAt: z.string() })),
		total_count: z.number()
	})
);

export function createSupabaseErrorGroupReader(client: SupabaseClient): ErrorGroupReader {
	return {
		async list({ status, limit, offset }) {
			const { data, error } = await client.rpc('list_platform_error_groups', {
				p_status: status,
				p_limit: limit,
				p_offset: offset
			});
			if (error) throw new Error('Failed to list errors', { cause: error });
			const parsed = errorGroupRowsSchema.safeParse(data ?? []);
			if (!parsed.success) throw new Error('Failed to read listed errors', { cause: parsed.error });
			const rows = parsed.data;
			return {
				total: rows[0]?.total_count ?? 0,
				groups: rows.map((row) => ({
					id: row.id,
					origin: row.origin,
					kind: row.kind,
					name: row.name,
					code: row.code,
					message: row.message,
					routeId: row.route_id,
					method: row.method,
					status: row.status,
					firstSeenAt: row.first_seen_at,
					lastSeenAt: row.last_seen_at,
					resolvedAt: row.resolved_at,
					occurrenceCount: row.occurrence_count,
					affectedUsers: row.affected_users,
					reports: row.reports
				}))
			};
		}
	};
}

export function createSupabaseErrorGroupResolver(client: SupabaseClient): ErrorGroupResolver {
	return {
		async resolve({ groupId, actorUserId }) {
			const resolvedAt = new Date().toISOString();
			const { data, error } = await client
				.from('platform_error_groups')
				.update({ status: 'resolved', resolved_at: resolvedAt, resolved_by: actorUserId })
				.eq('id', groupId)
				.eq('status', 'open')
				.select('id')
				.maybeSingle();
			if (error) throw new Error('Failed to resolve error', { cause: error });
			return data ? { status: 'resolved', resolvedAt } : { status: 'not_open' };
		},

		async reopen({ groupId, actorUserId, resolvedAt }) {
			const { error } = await client
				.from('platform_error_groups')
				.update({ status: 'open', resolved_at: null, resolved_by: null })
				.eq('id', groupId)
				.eq('status', 'resolved')
				.eq('resolved_by', actorUserId)
				.eq('resolved_at', resolvedAt);
			if (error) throw new Error('Failed to reopen error', { cause: error });
		}
	};
}

export async function cleanupPlatformErrors(client: SupabaseClient): Promise<number> {
	const { data, error } = await client.rpc('cleanup_old_platform_errors');
	if (error) throw new Error('Error retention failed', { cause: error });
	return typeof data === 'number' ? data : 0;
}
