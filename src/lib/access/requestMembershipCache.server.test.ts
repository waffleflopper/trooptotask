import { describe, expect, it } from 'vitest';
import type { OrganizationMembershipFacts } from './memberAccessProjection';
import { getOrLoadRequestMembership, type MembershipRequestCache } from './requestMembershipCache.server';

describe('request membership reuse', () => {
	it('keeps other account and Organization lookups independent of a held lookup', async () => {
		const request: MembershipRequestCache = {};
		let release!: (membership: OrganizationMembershipFacts) => void;
		const first = getOrLoadRequestMembership(
			request,
			'user-a',
			'org-a',
			() =>
				new Promise((resolve) => {
					release = resolve;
				})
		);
		try {
			await expect(
				getOrLoadRequestMembership(request, 'user-b', 'org-a', async () => ({ id: 'peer', role: 'admin' }))
			).resolves.toEqual({ id: 'peer', role: 'admin' });
			await expect(
				getOrLoadRequestMembership(request, 'user-a', 'org-b', async () => ({ id: 'foreign', role: 'owner' }))
			).resolves.toEqual({ id: 'foreign', role: 'owner' });
		} finally {
			release({ id: 'held', role: 'member', member_preset: 'viewer' });
		}
		await expect(first).resolves.toEqual({ id: 'held', role: 'member', member_preset: 'viewer' });
	});

	it('does not reuse a completed membership in a later request after revocation', async () => {
		let membership: OrganizationMembershipFacts | null = { id: 'member-a', role: 'owner' };
		const load = async () => {
			if (!membership) throw new Error('Membership revoked');
			return membership;
		};
		await expect(getOrLoadRequestMembership({}, 'user-a', 'org-a', load)).resolves.toEqual({
			id: 'member-a',
			role: 'owner'
		});
		membership = null;
		await expect(getOrLoadRequestMembership({}, 'user-a', 'org-a', load)).rejects.toThrow('Membership revoked');
	});
});
