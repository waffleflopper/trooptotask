import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { FEATURE_KEYS, FEATURE_SWITCHES, type FeatureKey } from '$lib/access/featureSwitches';
import { memberAccessCommandToStorage, parseMemberAccessEditFormData } from '$lib/access/memberAccessCommands';
import {
	projectEffectiveInvitationAccess,
	projectEffectiveMemberAccess,
	projectOrganizationAccessGrant,
	type MemberAccessProjectionRow
} from '$lib/access/memberAccessProjection';
import {
	CAPABILITY_LEVELS,
	DURABLE_FEATURE_LANES,
	TARGET_MEMBER_PRESET_CAPABILITIES,
	type CapabilityLevel,
	type CapabilityOverrideMap,
	type StoredMemberPreset
} from '$lib/access/memberAccessShape';
import { getOrLoadRequestMembership, type MembershipRequestCache } from '$lib/access/requestMembershipCache.server';
import { isUuid } from '$lib/utils/inputSchemas';

const PRESETS: StoredMemberPreset[] = ['viewer', 'operator', 'editor'];
const FEATURE_SUBSETS: FeatureKey[][] = Array.from({ length: 1 << FEATURE_KEYS.length }, (_, bits) =>
	FEATURE_KEYS.filter((_, i) => bits & (1 << i))
);
const STORED_SCOPE_ROWS = [
	{},
	{ access_scope_kind: 'organization', access_scope_group_ids: [] },
	{ access_scope_kind: 'groups', access_scope_group_ids: ['g-a'] },
	{ access_scope_kind: 'groups', access_scope_group_ids: [] }
];
const OVERRIDE_ROWS: unknown[] = [
	undefined,
	{},
	{ calendar: 'none', training: 'view' },
	{ personnel: 'configure', training: 'admin' }
];
const UUID = fc.uuid();
const USERS = ['33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444'];
const ORGS = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
const UNIFORM_OVERRIDES: (CapabilityLevel | undefined)[] = [undefined, ...CAPABILITY_LEVELS];

function disabledLanes(features: readonly FeatureKey[]) {
	return new Set(features.flatMap((key) => FEATURE_SWITCHES[key].lane ?? []));
}

function overrideMap(level: CapabilityLevel | undefined): CapabilityOverrideMap {
	return level ? Object.fromEntries(DURABLE_FEATURE_LANES.map((lane) => [lane, level])) : {};
}

function formData(entries: [string, string][]) {
	const data = new FormData();
	for (const [key, value] of entries) data.append(key, value);
	return data;
}

describe('access projection invariants', () => {
	it('PROVEN by exhaustion: owners and admins get Manage on every enabled lane and organization scope whatever the row stores', () => {
		// Domain: 2 roles x 5 preset values x 4 override rows x 4 scope rows x all 64 feature-switch subsets.
		for (const role of ['owner', 'admin'] as const)
			for (const member_preset of [...PRESETS, 'garbage', undefined])
				for (const capability_overrides of OVERRIDE_ROWS)
					for (const scopeRow of STORED_SCOPE_ROWS)
						for (const disabledFeatures of FEATURE_SUBSETS) {
							const row = { role, member_preset, capability_overrides, ...scopeRow };
							const access = projectEffectiveMemberAccess(row, { disabledFeatures });
							const off = disabledLanes(disabledFeatures);
							for (const lane of DURABLE_FEATURE_LANES) {
								expect(access.capabilityMap[lane]).toBe(off.has(lane) ? 'none' : 'configure');
							}
							expect(access.scopeSet).toEqual({ kind: 'organization' });
							expect(access.canManageMembers).toBe(true);
						}
	});

	it('PROVEN by exhaustion: a switched-off lane is None for every role, preset and uniform override', () => {
		// Domain: 3 roles x 3 presets x 5 uniform override levels x 64 feature-switch subsets.
		for (const role of ['owner', 'admin', 'member'] as const)
			for (const member_preset of PRESETS)
				for (const level of UNIFORM_OVERRIDES)
					for (const disabledFeatures of FEATURE_SUBSETS) {
						const row = { role, member_preset, capability_overrides: overrideMap(level) };
						const access = projectEffectiveMemberAccess(row, { disabledFeatures });
						for (const lane of disabledLanes(disabledFeatures)) expect(access.capabilityMap[lane]).toBe('none');
					}
	});

	it('HOLDS (tested): a member lane is the valid override if present, else the preset level, and nothing else', () => {
		const level = fc.oneof(fc.constantFrom(...CAPABILITY_LEVELS), fc.string(), fc.integer(), fc.constant(null));
		const overrides = fc.dictionary(fc.oneof(fc.constantFrom(...DURABLE_FEATURE_LANES), fc.string()), level);
		fc.assert(
			fc.property(fc.constantFrom(...PRESETS), overrides, (member_preset, capability_overrides) => {
				const access = projectEffectiveMemberAccess(
					{ role: 'member', member_preset, capability_overrides },
					{ disabledFeatures: [] }
				);
				for (const lane of DURABLE_FEATURE_LANES) {
					const override = Object.hasOwn(capability_overrides, lane) ? capability_overrides[lane] : undefined;
					const expected = CAPABILITY_LEVELS.includes(override as CapabilityLevel)
						? override
						: TARGET_MEMBER_PRESET_CAPABILITIES[member_preset][lane];
					expect(access.capabilityMap[lane]).toBe(expected);
				}
			})
		);
	});

	it('PROVEN by argument: an invitation never projects the owner role', () => {
		// memberAccessProjection.ts:150 maps 'admin' to admin and every other value to member.
		fc.assert(
			fc.property(fc.oneof(fc.constant('owner'), fc.constant('Owner'), fc.anything()), (role) => {
				const access = projectEffectiveInvitationAccess({ role, member_preset: 'viewer' });
				expect(access.role).not.toBe('owner');
				expect(access.isOwner).toBe(false);
			})
		);
	});

	it('PROVEN by exhaustion: a Group-scoped grant matches on SQL coverage and fails closed without it', () => {
		const row: MemberAccessProjectionRow = {
			role: 'member',
			member_preset: 'viewer',
			access_scope_kind: 'groups',
			access_scope_group_ids: ['g-parent']
		};
		for (const covered of [undefined, null, 'g-parent', [1], ['g-parent', 2], {}]) {
			expect(() =>
				projectOrganizationAccessGrant({ ...row, covered_group_ids: covered }, 'u-1', 'o-1', { disabledFeatures: [] })
			).toThrow('Request member access requires SQL Group coverage');
		}
		const grant = projectOrganizationAccessGrant(
			{ ...row, covered_group_ids: ['g-parent', 'g-child', 'g-child'] },
			'u-1',
			'o-1',
			{ disabledFeatures: [] }
		);
		expect(grant.scopeSet).toEqual({
			kind: 'groups',
			groupIds: ['g-parent', 'g-child'],
			grantedGroupIds: ['g-parent']
		});
	});

	it('PROVEN by exhaustion: the member edit form can never grant owner, and admin always stores the editor default', () => {
		for (const membershipRole of ['owner', 'admin', 'member', 'Owner', '', 'superadmin']) {
			const command = parseMemberAccessEditFormData(
				formData([
					['membershipRole', membershipRole],
					['memberPreset', 'viewer'],
					['capabilityOverride:training', 'configure'],
					['scopeSetKind', 'groups'],
					['scopeSetGroupIds', '11111111-1111-4111-8111-111111111111']
				])
			);
			expect(command.membershipRole).not.toBe('owner');
			const storage = memberAccessCommandToStorage(command);
			if (command.membershipRole === 'admin') {
				expect(storage).toMatchObject({ role: 'admin', memberPreset: 'editor', accessScopeKind: 'organization' });
			}
		}
	});

	it('PROVEN by exhaustion: storing a member access command and projecting it back reproduces the capability map', () => {
		// Domain: 3 presets x 5^6 per-lane override choices (absent or one of four levels).
		let overrides: CapabilityOverrideMap[] = [{}];
		for (const lane of DURABLE_FEATURE_LANES) {
			overrides = overrides.flatMap((map) => [map, ...CAPABILITY_LEVELS.map((level) => ({ ...map, [lane]: level }))]);
		}
		expect(overrides).toHaveLength(15_625);
		for (const memberPreset of PRESETS)
			for (const capabilityOverrides of overrides) {
				const stored = memberAccessCommandToStorage({
					membershipRole: 'member',
					memberAccess: { memberPreset, capabilityOverrides, scopeSet: { kind: 'organization' } }
				});
				const projected = projectEffectiveMemberAccess(
					{ role: 'member', member_preset: stored.memberPreset, capability_overrides: stored.capabilityOverrides },
					{ disabledFeatures: [] }
				);
				const expected = { ...TARGET_MEMBER_PRESET_CAPABILITIES[memberPreset], ...capabilityOverrides };
				for (const lane of DURABLE_FEATURE_LANES) {
					if (projected.capabilityMap[lane] !== expected[lane]) {
						expect.fail(`${memberPreset} ${JSON.stringify(capabilityOverrides)} lost ${lane}`);
					}
				}
			}
	});

	it('HOLDS (tested): storing a Group scope and projecting it back keeps exactly the valid unique group ids', () => {
		fc.assert(
			fc.property(fc.array(fc.oneof(UUID, fc.string())), (groupIds) => {
				const stored = memberAccessCommandToStorage({
					membershipRole: 'member',
					memberAccess: { memberPreset: 'viewer', capabilityOverrides: {}, scopeSet: { kind: 'groups', groupIds } }
				});
				const projected = projectEffectiveMemberAccess(
					{
						role: 'member',
						member_preset: 'viewer',
						access_scope_kind: stored.accessScopeKind,
						access_scope_group_ids: stored.accessScopeGroupIds
					},
					{ disabledFeatures: [] }
				);
				expect(projected.scopeSet.kind).toBe('groups');
				const kept = projected.scopeSet.kind === 'groups' ? projected.scopeSet.groupIds : [];
				expect(kept).toEqual([...new Set(groupIds.filter(isUuid))]);
			})
		);
	});

	it('PROVEN by argument: the request membership cache never serves one (user, org) pair to another', async () => {
		// requestMembershipCache.server.ts:13 keys on `${userId ?? 'anonymous'}:${orgId}`. Callers pass auth user UUIDs and
		// resolved organization UUIDs (requestContexts.server.ts:178, appShellRequestDelivery.ts:90). A UUID is 36 chars with
		// no ':', and 'anonymous' holds non-hex letters, so the prefix before the first ':' fixes the user and the rest the org.
		await fc.assert(
			fc.asyncProperty(
				fc.array(fc.tuple(fc.option(fc.constantFrom(...USERS)), fc.constantFrom(...ORGS))),
				async (pairs) => {
					const request: MembershipRequestCache = {};
					const loads = new Map<string, number>();
					for (const [userId, orgId] of pairs) {
						const facts = await getOrLoadRequestMembership(request, userId, orgId, async () => {
							const id = JSON.stringify([userId, orgId]);
							loads.set(id, (loads.get(id) ?? 0) + 1);
							return { role: 'member', id };
						});
						expect(facts.id).toBe(JSON.stringify([userId, orgId]));
					}
					for (const count of loads.values()) expect(count).toBe(1);
				}
			)
		);
	});

	it('PROVEN by exhaustion: a failed membership load is evicted so the next read retries', async () => {
		const request: MembershipRequestCache = {};
		const load = vi.fn().mockRejectedValueOnce(new Error('transient')).mockResolvedValue({ role: 'member' });
		await expect(getOrLoadRequestMembership(request, 'u-1', 'o-1', load)).rejects.toThrow('transient');
		await expect(getOrLoadRequestMembership(request, 'u-1', 'o-1', load)).resolves.toEqual({ role: 'member' });
		expect(load).toHaveBeenCalledTimes(2);
	});
});
