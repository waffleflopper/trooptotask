import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '$lib/server/database';
import { getDefaultUserOrgPreferences } from '$features/identity/contracts';
import { createRootOrgLayoutLoad } from './rootOrgLayoutLoad.server';

describe('createRootOrgLayoutLoad', () => {
	it('loads member identity and Group permissions when commercial storage is unavailable', async () => {
		function clientWithRetainedRow(table: string, row: Record<string, unknown>): SupabaseClient {
			return {
				rpc(name: string, args: { p_organization_id: string }) {
					if (name !== 'read_request_member_access' || table !== 'organization_memberships')
						throw new Error('Unexpected admission RPC');
					return {
						maybeSingle: async () => ({
							data:
								args.p_organization_id === row.organization_id
									? { ...row, covered_group_ids: row.access_scope_group_ids ?? [] }
									: null,
							error: null
						})
					};
				},
				from(requestedTable: string) {
					if (requestedTable !== table) throw new Error(`Storage unavailable: ${requestedTable}`);
					const filters: Record<string, unknown> = {};
					const query = {
						select: () => query,
						eq(column: string, value: unknown) {
							filters[column] = value;
							return query;
						},
						async maybeSingle() {
							return {
								data: Object.entries(filters).every(([column, value]) => row[column] === value) ? row : null,
								error: null
							};
						}
					};
					return query;
				}
			} as unknown as SupabaseClient;
		}
		const supabase = clientWithRetainedRow('organizations', {
			id: 'org-1',
			name: 'Test Unit',
			url_slug: 'test-unit',
			suspended_at: null
		});
		const userSupabase = clientWithRetainedRow('organization_memberships', {
			id: 'membership-1',
			organization_id: 'org-1',
			user_id: 'user-1',
			role: 'member',
			member_preset: 'viewer',
			capability_overrides: { calendar: 'operate' },
			access_scope_kind: 'groups',
			access_scope_group_ids: ['group-alpha']
		});
		const load = createRootOrgLayoutLoad({
			getAdmittedRequestClient: () => ({ supabase, userId: 'user-1' }),
			createFirstPaintChromePort: () => ({
				getFirstPaintChrome: async () => ({
					announcements: [],
					whatsNew: [],
					preferences: getDefaultUserOrgPreferences(),
					account: { email: null, hasTwoFactor: false, profile: { status: 'loaded' as const, profile: null } }
				})
			})
		});
		const result = await load({
			params: { orgId: 'test-unit' },
			locals: { actor: { userId: 'user-1' }, user: { id: 'user-1' }, supabase: userSupabase } as unknown as App.Locals,
			cookies: {} as Parameters<typeof load>[0]['cookies'],
			depends: vi.fn(),
			url: new URL('http://localhost/org/test-unit/calendar')
		});
		expect(result.shell).toMatchObject({
			kind: 'ready',
			org: { id: 'org-1', name: 'Test Unit', urlSegment: 'test-unit' },
			user: { id: 'user-1' },
			member: {
				membershipId: 'membership-1',
				role: 'member',
				capabilityMap: { calendar: 'operate', personnel: 'view' },
				scopeSet: { kind: 'groups', groupIds: ['group-alpha'] }
			}
		});
		expect(result.shell.state).toEqual({ orgSuspended: false });
	});
});

describe('owner setup entry stream', () => {
	it.each(['owner', 'member'] as const)('delivers setup data only to an owner, viewer %s', async (role) => {
		const { createReadyAppShellRouteData } = await import('./appShell.test-support');
		const state = { branch: null, answers: {}, finishedAt: null, prompts: {} };
		let complete!: (value: import('$features/organization/contracts').SetupEntryData) => void;
		const entry = new Promise<import('$features/organization/contracts').SetupEntryData>((resolve) => {
			complete = resolve;
		});
		const reads: string[] = [];
		const load = createRootOrgLayoutLoad({
			createAppShellRequest: () => ({
				loadFirstPaint: async () => createReadyAppShellRouteData({ role }),
				loadDeferredChrome: async () => {
					throw new Error('Unexpected chrome read');
				}
			}),
			streamSetupEntry: (context) => {
				reads.push(context.orgId);
				return entry;
			}
		});
		const result = await load({
			params: { orgId: 'org-1' },
			locals: {} as App.Locals,
			cookies: {} as Parameters<typeof load>[0]['cookies'],
			depends: () => {},
			url: new URL('http://localhost/org/org-1')
		});
		expect(result.shell.kind).toBe('ready');
		complete({ orgId: 'org-1', state, today: '2026-10-27', entry: { prompt: { kind: 'invitation' }, resume: null } });
		if (role === 'owner') {
			await expect(result.organizationSetup).resolves.toEqual({
				orgId: 'org-1',
				state,
				today: '2026-10-27',
				entry: { prompt: { kind: 'invitation' }, resume: null }
			});
			expect(reads).toEqual(['org-1']);
		} else {
			expect(result.organizationSetup).toBeNull();
			expect(reads).toEqual([]);
		}
	});
});

describe('notification count stream', () => {
	it.each([
		['the count', { part: 'notification-count', ok: true, unreadNotificationCount: 4 } as const, 4],
		['null for a failed read', { part: 'notification-count', ok: false, reason: 'down' } as const, null]
	])('streams %s with the page', async (_name, chrome, expected) => {
		const { createReadyAppShellRouteData } = await import('./appShell.test-support');
		const load = createRootOrgLayoutLoad({
			createAppShellRequest: () => ({
				loadFirstPaint: async () => createReadyAppShellRouteData({ role: 'member' }),
				loadDeferredChrome: async () => chrome
			})
		});
		const result = await load({
			params: { orgId: 'org-1' },
			locals: {} as App.Locals,
			cookies: {} as Parameters<typeof load>[0]['cookies'],
			depends: () => {},
			url: new URL('http://localhost/org/org-1')
		});
		await expect(result.unreadNotificationCount).resolves.toBe(expected);
	});
});
