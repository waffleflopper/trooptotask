import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import type { SupabaseClient } from '$lib/server/database';
import { DURABLE_FEATURE_LANES, type CapabilityLevel, type DurableFeatureLane } from '$lib/access/memberAccessShape';

export interface MemberAccess {
	lane: DurableFeatureLane;
	level: CapabilityLevel;
	/** Null reaches the whole Organization. */
	groupIds?: string[] | null;
	role?: 'member' | 'admin';
}

export interface DisposableSupabase {
	service: SupabaseClient;
	createOrganization(): Promise<string>;
	signInMember(orgId: string, access: MemberAccess): Promise<SupabaseClient>;
}

const clientOptions = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

type Response = { data: unknown; error: { message: string; code?: string } | null };

export async function must<R extends Response>(
	query: PromiseLike<R>
): Promise<NonNullable<Extract<R, { error: null }>['data']>> {
	const { data, error } = await query;
	if (error) throw new Error(`${error.code ?? 'unknown'}: ${error.message}`);
	return data as NonNullable<Extract<R, { error: null }>['data']>;
}

/** Only scripts/ci/database.py sets these, for a project it started and will delete, never the dev database. */
function disposableCoordinates() {
	const url = process.env.T2T_PROBE_API_URL;
	const serviceKey = process.env.T2T_PROBE_SERVICE_KEY;
	const anonKey = process.env.T2T_PROBE_ANON_KEY;
	const projectId = process.env.T2T_PROBE_PROJECT_ID;
	if (!url || !serviceKey || !anonKey || !projectId?.startsWith('t2t-ci-db-')) {
		throw new Error('Database contracts run only through `npm run test:db`, against a disposable project');
	}
	if (!['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
		throw new Error(`Database contracts refuse a non-loopback API: ${new URL(url).hostname}`);
	}
	return { url, serviceKey, anonKey };
}

export function disposableSupabase(): DisposableSupabase {
	const { url, serviceKey, anonKey } = disposableCoordinates();
	const service = createClient(url, serviceKey, clientOptions) as SupabaseClient;

	async function createUser() {
		const email = `contract-${randomUUID()}@example.test`;
		const password = `Contract-${randomUUID()}`;
		const { user } = await must(service.auth.admin.createUser({ email, password, email_confirm: true }));
		return { id: user.id, email, password };
	}

	return {
		service,
		async createOrganization() {
			const creator = await createUser();
			const { id } = await must(
				service
					.from('organizations')
					.insert({ name: `Contract ${randomUUID()}`, created_by: creator.id })
					.select('id')
					.single()
			);
			return id;
		},
		async signInMember(orgId, { lane, level, groupIds = null, role = 'member' }) {
			const user = await createUser();
			await must(
				service.from('organization_memberships').insert({
					organization_id: orgId,
					user_id: user.id,
					role,
					member_preset: 'viewer',
					capability_overrides: Object.fromEntries(
						DURABLE_FEATURE_LANES.map((name) => [name, name === lane ? level : 'none'])
					),
					access_scope_kind: groupIds === null ? 'organization' : 'groups',
					access_scope_group_ids: groupIds ?? []
				})
			);
			const client = createClient(url, anonKey, clientOptions) as SupabaseClient;
			await must(client.auth.signInWithPassword({ email: user.email, password: user.password }));
			return client;
		}
	};
}
