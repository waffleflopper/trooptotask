import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createClientAccess } from '$lib/access/clientAccess';
import {
	CAPABILITY_LEVELS,
	DURABLE_FEATURE_LANES,
	capabilityMeets,
	createCapabilityMap,
	type AdvisoryGroupScope,
	type CapabilityLevel,
	type CapabilityMap,
	type MembershipRole
} from '$lib/access/memberAccessShape';
import {
	POLICY_ACTION_CATALOG,
	evaluatePolicyDecision,
	type FeatureLanePolicyAction,
	type IdentityOwnedPolicyAction,
	type OrganizationGovernancePolicyAction,
	type PolicyAction,
	type PolicyResource
} from '$lib/access/policyEvaluator';
import { groupsInScope, matchScopeSet } from '$lib/access/scopeSetAccess';
import { evaluateAuthoritativePolicyDecision } from '$lib/access/serverPolicy.server';

// Finite domains. Group ids are opaque strings compared with Array.includes (scopeSetAccess.ts:32),
// so three named groups plus one outsider exercise every membership relation a scope set can have.
const ROLES: MembershipRole[] = ['owner', 'admin', 'member'];
const ALL_ACTIONS: PolicyAction[] = Object.values(POLICY_ACTION_CATALOG).flatMap((lane) => Object.values(lane));
const FEATURE_ACTIONS = ALL_ACTIONS.filter((a): a is FeatureLanePolicyAction => a.owner.kind === 'feature-lane');
const GOVERNANCE_ACTIONS = ALL_ACTIONS.filter(
	(a): a is OrganizationGovernancePolicyAction => a.owner.kind === 'organization-governance'
);
const IDENTITY_ACTIONS = ALL_ACTIONS.filter((a): a is IdentityOwnedPolicyAction => a.owner.kind === 'identity-owned');
const GROUP_UNIVERSE = ['g-a', 'g-b', 'g-c'];
const SCOPES: AdvisoryGroupScope[] = [
	{ kind: 'organization' },
	...[0, 1, 2, 3, 4, 5, 6, 7].map(
		(bits): AdvisoryGroupScope => ({ kind: 'groups', groupIds: GROUP_UNIVERSE.filter((_, i) => bits & (1 << i)) })
	)
];
const RESOURCES: PolicyResource[] = [
	{ kind: 'organization' },
	{ kind: 'unscoped' },
	...[...GROUP_UNIVERSE, 'g-outside'].map((groupId): PolicyResource => ({ kind: 'group', groupId })),
	{ kind: 'user', userId: 'u-1' },
	{ kind: 'user', userId: 'u-2' }
];
const UNIFORM_MAPS = CAPABILITY_LEVELS.map((level) => createCapabilityMap(level));

function allCapabilityMaps(): CapabilityMap[] {
	const maps: CapabilityMap[] = [{} as CapabilityMap];
	for (const lane of DURABLE_FEATURE_LANES) {
		const next: CapabilityMap[] = [];
		for (const map of maps) for (const level of CAPABILITY_LEVELS) next.push({ ...map, [lane]: level });
		maps.splice(0, maps.length, ...next);
	}
	return maps;
}

function decide(input: {
	action: PolicyAction;
	role?: MembershipRole;
	userId?: string | null;
	capabilityMap?: CapabilityMap;
	scopeSet?: AdvisoryGroupScope;
	resource?: PolicyResource;
}) {
	return evaluatePolicyDecision({
		decisionKind: 'server-authoritative',
		actor: { membershipRole: input.role ?? 'member', userId: input.userId },
		action: input.action,
		capabilityMap: input.capabilityMap ?? createCapabilityMap('none'),
		scopeSet: input.scopeSet ?? { kind: 'organization' },
		resource: input.resource ?? { kind: 'organization' }
	});
}

function rank(level: CapabilityLevel) {
	return CAPABILITY_LEVELS.indexOf(level);
}

describe('access policy invariants', () => {
	it('PROVEN by exhaustion: a feature action reads only its own lane of the capability map', () => {
		// Domain: every feature action x all 4^6 capability maps.
		const maps = allCapabilityMaps();
		expect(maps).toHaveLength(4096);
		for (const action of FEATURE_ACTIONS) {
			for (const capabilityMap of maps) {
				const own = createCapabilityMap(capabilityMap[action.owner.lane]);
				if (decide({ action, capabilityMap }).allowed !== decide({ action, capabilityMap: own }).allowed) {
					expect.fail(`${action.id} changed its decision when lanes other than ${action.owner.lane} changed`);
				}
			}
		}
	});

	it('PROVEN by exhaustion: raising a capability level never turns an allow into a deny', () => {
		// Domain: feature actions x roles x 9 scope sets x 8 resources x every ordered level pair.
		// With the lane-isolation proof above this covers every pointwise-larger capability map.
		for (const action of FEATURE_ACTIONS)
			for (const role of ROLES)
				for (const scopeSet of SCOPES)
					for (const resource of RESOURCES)
						for (const low of CAPABILITY_LEVELS)
							for (const high of CAPABILITY_LEVELS) {
								if (rank(low) > rank(high)) continue;
								const lowAllowed = decide({
									action,
									role,
									scopeSet,
									resource,
									capabilityMap: createCapabilityMap(low)
								});
								const highAllowed = decide({
									action,
									role,
									scopeSet,
									resource,
									capabilityMap: createCapabilityMap(high)
								});
								if (lowAllowed.allowed && !highAllowed.allowed) {
									expect.fail(`${action.id}: ${low} allowed but ${high} denied`);
								}
							}
	});

	it('PROVEN by exhaustion: a level below the required one always denies with missing-capability', () => {
		for (const action of FEATURE_ACTIONS)
			for (const level of CAPABILITY_LEVELS) {
				if (rank(level) >= rank(action.requiredCapability)) continue;
				const decision = decide({ action, role: 'owner', capabilityMap: createCapabilityMap(level) });
				expect(decision).toMatchObject({ allowed: false, reasonCode: 'denied:missing-capability' });
			}
	});

	it('PROVEN by exhaustion: governance allows owner >= admin >= member and denies members every governance action', () => {
		// Domain: governance actions x 4 uniform maps x 9 scopes x 8 resources. Role order is the only input that matters.
		for (const action of GOVERNANCE_ACTIONS)
			for (const capabilityMap of UNIFORM_MAPS)
				for (const scopeSet of SCOPES)
					for (const resource of RESOURCES) {
						const [owner, admin, member] = ROLES.map(
							(role) => decide({ action, role, capabilityMap, scopeSet, resource }).allowed
						);
						expect(owner).toBe(true);
						expect(member).toBe(false);
						expect(admin).toBe(action.owner.access === 'admin-or-owner');
					}
	});

	it('PROVEN by argument: an unknown membership role is denied every governance action', () => {
		// policyEvaluator.ts:645 denies owner-only for anything !== 'owner'; :653 admits only Set.has('owner'|'admin'),
		// which is SameValueZero equality, so no other string passes. fast-check samples the argument.
		fc.assert(
			fc.property(
				fc.string().filter((role) => role !== 'owner' && role !== 'admin'),
				fc.constantFrom(...GOVERNANCE_ACTIONS),
				(role, action) => {
					expect(decide({ action, role: role as MembershipRole, capabilityMap: UNIFORM_MAPS[3] }).allowed).toBe(false);
				}
			)
		);
	});

	it('PROVEN by exhaustion: a Group scope set admits only unscoped resources and its own groups', () => {
		// Domain: 9 scope sets x 8 resources x feature actions at 'configure'.
		for (const scopeSet of SCOPES)
			for (const resource of RESOURCES)
				for (const action of FEATURE_ACTIONS) {
					const allowed = decide({ action, scopeSet, resource, capabilityMap: UNIFORM_MAPS[3] }).allowed;
					if (scopeSet.kind === 'organization') {
						expect(allowed).toBe(true);
						continue;
					}
					const inside =
						resource.kind === 'unscoped' || (resource.kind === 'group' && scopeSet.groupIds.includes(resource.groupId));
					expect(allowed).toBe(inside);
				}
		for (const scopeSet of SCOPES) {
			const visible = groupsInScope(
				[...GROUP_UNIVERSE, 'g-outside'].map((id) => ({ id })),
				scopeSet
			).map((g) => g.id);
			if (scopeSet.kind === 'groups') expect(visible).toEqual(scopeSet.groupIds);
		}
	});

	it('PROVEN by exhaustion: an identity-owned action allows exactly a signed-in actor acting on their own user', () => {
		// Domain: identity actions x 5 user ids x 3 roles x 9 scopes x 8 resources x 2 maps.
		for (const action of IDENTITY_ACTIONS)
			for (const userId of [undefined, null, '', 'u-1', 'u-2'])
				for (const role of ROLES)
					for (const scopeSet of SCOPES)
						for (const resource of RESOURCES)
							for (const capabilityMap of [UNIFORM_MAPS[0], UNIFORM_MAPS[3]]) {
								const allowed = decide({ action, role, userId, scopeSet, resource, capabilityMap }).allowed;
								expect(allowed).toBe(Boolean(userId) && resource.kind === 'user' && resource.userId === userId);
							}
	});

	it('PROVEN by exhaustion: every denial is captured for audit and every allowed write or governance action is too', () => {
		for (const action of ALL_ACTIONS)
			for (const role of ROLES)
				for (const capabilityMap of UNIFORM_MAPS)
					for (const scopeSet of SCOPES)
						for (const resource of RESOURCES) {
							const decision = decide({ action, role, userId: 'u-1', capabilityMap, scopeSet, resource });
							if (!decision.allowed) expect(decision.audit).toEqual({ capture: true, category: 'denied' });
							else expect(decision.audit.capture).toBe(action.accessMode !== 'read');
						}
	});

	it('PROVEN by exhaustion: client affordances and server decisions agree for the same grant facts', async () => {
		// Domain: feature + governance actions x 3 roles x 4 uniform maps x 9 scopes x 8 resources.
		for (const role of ROLES)
			for (const capabilityMap of UNIFORM_MAPS)
				for (const scopeSet of SCOPES) {
					const client = createClientAccess({ membershipRole: role, capabilityMap, scopeSet });
					const ports = { auth: { role, userId: 'u-1', capabilityMap, scopeSet } } as unknown as Parameters<
						typeof evaluateAuthoritativePolicyDecision
					>[0];
					for (const resource of RESOURCES) {
						for (const action of FEATURE_ACTIONS) {
							const server = await evaluateAuthoritativePolicyDecision(ports, action, resource);
							const affordance = client.affordanceForFeatureAction(action, resource);
							if (affordance.allowed !== server.allowed || affordance.visible !== server.allowed) {
								expect.fail(`${action.id} ${role} ${JSON.stringify(scopeSet)} ${JSON.stringify(resource)}`);
							}
						}
						for (const action of GOVERNANCE_ACTIONS) {
							const server = await evaluateAuthoritativePolicyDecision(ports, action, resource);
							expect(client.affordanceForGovernanceAction(action, resource).allowed).toBe(server.allowed);
						}
					}
				}
	});

	it('PROVEN by exhaustion: the client scope and capability shortcuts agree with the shared evaluator', () => {
		for (const scopeSet of SCOPES)
			for (const resource of RESOURCES) {
				const client = createClientAccess({ membershipRole: 'member', capabilityMap: UNIFORM_MAPS[0], scopeSet });
				expect(client.isResourceInScope(resource)).toBe(matchScopeSet(scopeSet, resource).kind !== 'out-of-scope');
			}
		for (const lane of DURABLE_FEATURE_LANES)
			for (const level of CAPABILITY_LEVELS)
				for (const required of ['view', 'operate', 'configure'] as const) {
					const capabilityMap = { ...UNIFORM_MAPS[0], [lane]: level };
					const client = createClientAccess({ membershipRole: 'member', capabilityMap });
					expect(client.hasCapability(lane, required)).toBe(capabilityMeets(level, required));
				}
	});
});
