import type { SupabaseClient } from '$lib/server/database';
import { describe, expect, it, vi } from 'vitest';
import { autoAcceptOrgInvites } from './autoAcceptInvitations.server';

function createMockSupabase(invitations: Array<{ id: string }> = [], rpcStatuses: Record<string, string | null> = {}) {
	const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];

	const mock = {
		from: vi.fn((table: string) => {
			if (table !== 'organization_invitations') return {};
			return {
				select: vi.fn().mockReturnValue({
					eq: vi.fn().mockReturnValue({
						eq: vi.fn().mockReturnValue({
							order: vi.fn().mockReturnValue({ range: vi.fn().mockResolvedValue({ data: invitations, error: null }) })
						})
					})
				})
			};
		}),
		rpc: vi.fn((fn: string, args: { p_invitation_id: string }) => {
			rpcCalls.push({ fn, args });
			const status = rpcStatuses[args.p_invitation_id] ?? 'accepted';
			return {
				single: vi.fn().mockResolvedValue({
					data: {
						accept_status: status,
						accepted_organization_id: status === 'unavailable' ? null : 'org-1'
					},
					error: null
				})
			};
		}),
		_rpcCalls: rpcCalls
	};

	return mock;
}

describe('autoAcceptOrgInvites', () => {
	it('accepts pending invitations through the hardened invitation RPC', async () => {
		const supabase = createMockSupabase([{ id: 'invite-1' }, { id: 'invite-2' }]);

		const result = await autoAcceptOrgInvites(
			{ supabase: supabase as unknown as SupabaseClient },
			' TEST@Example.com '
		);

		expect(result).toEqual({ accepted: 2, unavailable: 0 });
		expect(supabase.from).toHaveBeenCalledWith('organization_invitations');
		expect(supabase._rpcCalls).toEqual([
			{ fn: 'accept_organization_invitation', args: { p_invitation_id: 'invite-1' } },
			{ fn: 'accept_organization_invitation', args: { p_invitation_id: 'invite-2' } }
		]);
	});
});
