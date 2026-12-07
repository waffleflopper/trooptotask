import { readdirSync } from 'node:fs';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createTestContext } from '$lib/server/adapters/inMemory.test-support';
import { parseMemberAccessEditFormData } from '$lib/access/memberAccessCommands';
import {
	leaveOrganization,
	removeOrganizationMember,
	updateOrganizationMemberAccess,
	type OrganizationMembershipUpdateInput,
	type OrganizationSettingsMemberManagementPort
} from '$features/organization/memberManagement.server';
import { memberAccessFixture } from '$features/organization/authWorkflowFixtures.test-support';
import { scopeTree } from '$features/organization/scopeGroups';
import type { ScopeGroup, SettingsMemberRow } from '$features/organization/memberSettingsTypes';
import { buildMembersSettingsSection } from '$features/organization/membersSettings.server';
import type { SettingsAccessSourceRow } from '$features/organization/organizationSettingsTypes';
import { classifyAccessRequestSetupState } from '$features/identity/index.server';
import type {
	AccessRequestAuthEmailOutbox,
	AccessRequestSetupLink,
	AccessRequestSetupState
} from '$features/identity/contracts';
import { reinvitableInvitationIds } from '$features/organization/settingsMemberAccessModel';
import { parseInviteAddresses } from '$features/organization/inviteAddresses';
import {
	getPreferredOrganizationUrlSegment,
	isOrganizationIdSegment,
	validateOrganizationUrlSlug
} from '$features/organization/url';
import { SettingsMemberAccessWorkspace } from '$features/organization/settingsMemberAccessWorkspace.svelte';

const MEMBERSHIP_ID = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-08-04T12:00:00.000Z');
const PAST = '2026-08-01T12:00:00.000Z';
const FUTURE = '2026-08-10T12:00:00.000Z';

function* every<T>(...axes: readonly (readonly T[])[]): Generator<T[]> {
	if (axes.length === 0) {
		yield [];
		return;
	}
	const [head, ...rest] = axes;
	for (const value of head) for (const tail of every(...rest)) yield [value, ...tail];
}

function unexpected(): never {
	throw new Error('not used by member removal or access updates');
}

function membershipPort(membership: { userId: string; role: string | null }) {
	const removed: { membershipId: string; expectedRole: string }[] = [];
	const updated: OrganizationMembershipUpdateInput[] = [];
	const port: OrganizationSettingsMemberManagementPort = {
		findPendingInvitationEmails: unexpected,
		findPendingInvitationById: unexpected,
		findUserAccountByEmail: unexpected,
		createInvitations: unexpected,
		createOrLinkApprovedAccessRequestForInvitation: unexpected,
		blockInvitationAfterAccessRequestBridgeFailure: unexpected,
		revokeInvitation: unexpected,
		setMemberName: unexpected,
		async findMembershipById() {
			return {
				...membership,
				email: 'target@example.com',
				canManageMembers: membership.role === 'admin',
				storedLevels: memberAccessFixture().capabilityOverrides as never
			};
		},
		async removeMembership(_orgId, membershipId, expectedRole) {
			removed.push({ membershipId, expectedRole });
			return null;
		},
		async updateMembership(input) {
			updated.push(input);
			return null;
		},
		async getOrganizationName() {
			return 'Alpha Company';
		},
		async findOrganizationGroups(_orgId, groupIds) {
			return groupIds.map((id) => ({ id, name: id }));
		}
	};
	return { port, removed, updated };
}

const groupForest = fc
	.array(
		fc.record({
			parent: fc.option(fc.nat(), { nil: null }),
			orphan: fc.boolean(),
			name: fc.constantFrom('HQ', 'Alpha', 'alpha ', 'Bravo', '1st Platoon'),
			memberCount: fc.nat({ max: 5 })
		}),
		{ maxLength: 14 }
	)
	.chain((specs) => {
		const groups: ScopeGroup[] = specs.map((spec, index) => ({
			id: `g${index}`,
			name: spec.name,
			parentId: spec.parent === null || index === 0 ? null : spec.orphan ? 'missing' : `g${spec.parent % index}`,
			memberCount: spec.memberCount
		}));
		return fc.shuffledSubarray(groups, { minLength: groups.length, maxLength: groups.length });
	});

function subtreeOf(groups: readonly ScopeGroup[], id: string): Set<string> {
	const members = new Set([id]);
	for (let grew = true; grew; ) {
		grew = false;
		for (const group of groups)
			if (group.parentId && members.has(group.parentId) && !members.has(group.id)) {
				members.add(group.id);
				grew = true;
			}
	}
	return members;
}

function invitationSource(id: string, status: string, expiresAt: string | undefined): SettingsAccessSourceRow {
	return {
		id,
		email: `${id}@example.com`,
		role: 'member',
		status,
		created_at: '2026-07-01T09:00:00Z',
		expires_at: expiresAt,
		member_preset: 'editor',
		capability_overrides: {},
		access_scope_kind: 'organization',
		access_scope_group_ids: []
	};
}

function setupLink(overrides: Partial<AccessRequestSetupLink> = {}): AccessRequestSetupLink {
	return {
		id: 'link-1',
		created_at: '2026-07-20T12:00:00.000Z',
		expires_at: FUTURE,
		claimed_at: null,
		failed_at: null,
		failure_reason: null,
		used_at: null,
		revoked_at: null,
		revocation_reason: null,
		...overrides
	};
}

function delivery(status: AccessRequestAuthEmailOutbox['status']): AccessRequestAuthEmailOutbox {
	return {
		id: 'outbox-1',
		setup_link_id: 'link-1',
		status,
		attempt_count: 1,
		last_error: null,
		created_at: '2026-07-20T12:00:00.000Z',
		updated_at: '2026-07-20T12:00:00.000Z',
		sent_at: status === 'sent' ? '2026-07-20T12:00:00.000Z' : null
	};
}

describe('organization invariants', () => {
	// memberManagement.server.ts:917, :991, :1036 are the only member writes from organization settings. Each must
	// refuse an owner row and pass the role it read as expectedRole, the compare-and-set the storage RPC checks.
	// Domain: actor role x stored target role (including unexpected values) x operation x requested role. Step-up
	// always allows, and an owner actor passes every governance policy, so for owner actors only the owner guards
	// stand between the request and the write. Admin actors may also be refused by policy (403).
	it('PROVEN by exhaustion: no member removal, leave or access update writes an owner row or grants owner', async () => {
		const targetRoles = ['owner', 'admin', 'member', null, 'superuser'];
		const operations = ['remove', 'leave', 'update-member', 'update-admin'];
		for (const [actorRole, targetRole, operation] of every<string | null>(
			['owner', 'admin'],
			targetRoles,
			operations
		)) {
			const ctx = createTestContext({
				auth: { userId: 'actor-1', orgId: 'org-1', role: actorRole as 'owner' | 'admin' }
			});
			const ports = { auth: ctx.auth, audit: ctx.audit, notifications: ctx.notifications };
			const { port, removed, updated } = membershipPort({
				userId: operation === 'leave' ? 'actor-1' : 'member-1',
				role: targetRole
			});
			const run =
				operation === 'remove'
					? removeOrganizationMember(
							{ ...ports, settings: port, sensitiveActionAuthorizer: ctx.sensitiveActionAuthorizer },
							{ membershipId: MEMBERSHIP_ID }
						)
					: operation === 'leave'
						? leaveOrganization({ ...ports, settings: port }, { membershipId: MEMBERSHIP_ID, confirmation: 'YES' })
						: updateOrganizationMemberAccess(
								{
									...ports,
									settings: port,
									sensitiveActionAuthorizer: ctx.sensitiveActionAuthorizer,
									disabledFeatures: ctx.disabledFeatures
								},
								{
									membershipId: MEMBERSHIP_ID,
									membershipRole: operation === 'update-admin' ? 'admin' : 'member',
									memberAccess: operation === 'update-admin' ? null : memberAccessFixture()
								}
							);
			const outcome = await run.then(
				() => 'written',
				(error: { status?: number }) => error.status
			);
			const editable = targetRole === 'admin' || targetRole === 'member';
			const label = `${actorRole} ${operation} ${targetRole}`;
			if (!editable) expect(outcome, label).toBe(targetRole === 'owner' ? 400 : 500);
			else if (actorRole === 'owner') expect(outcome, label).toBe('written');
			else expect(['written', 403], label).toContain(outcome);
			expect(removed.length + updated.length, label).toBe(outcome === 'written' ? 1 : 0);
			for (const write of [...removed, ...updated]) expect(write.expectedRole, label).toBe(targetRole);
			for (const write of updated) expect(['admin', 'member'], label).toContain(write.role);
		}
	});

	// memberAccessCommands.ts:114 is the only way a settings form names a role; it feeds :1036 above.
	it('the member access form parser yields member or admin for any submitted role value', () => {
		fc.assert(
			fc.property(fc.oneof(fc.constantFrom('owner', 'admin', 'member', 'OWNER', ''), fc.string()), (role) => {
				const form = new FormData();
				form.set('membershipRole', role);
				form.set('memberPreset', 'viewer');
				expect(['admin', 'member']).toContain(parseMemberAccessEditFormData(form).membershipRole);
			})
		);
	});

	// scopeGroups.ts:18 renders every Group picker and scope summary. Groups arrive in any order, and a parent
	// outside the loaded set makes its child a root. The DB keeps the tree acyclic (see the findings file).
	it('scopeTree lists every group of an acyclic forest once, parents first, with depth levels and subtree counts', () => {
		fc.assert(
			fc.property(groupForest, (groups) => {
				const tree = scopeTree(groups);
				const position = new Map(tree.ordered.map((group, index) => [group.id, index]));
				expect(tree.ordered.map((group) => group.id).toSorted()).toEqual(groups.map((group) => group.id).toSorted());
				for (const group of tree.ordered) {
					const parent = group.parentId ? tree.ordered.find((candidate) => candidate.id === group.parentId) : undefined;
					expect(group.level).toBe(parent ? parent.level + 1 : 0);
					if (parent) expect(position.get(parent.id)!).toBeLessThan(position.get(group.id)!);
				}
				for (const option of tree.options) {
					const subtree = subtreeOf(groups, option.id);
					const people = groups.filter((group) => subtree.has(group.id)).reduce((sum, g) => sum + g.memberCount, 0);
					expect(option.count).toBe(people);
				}
			})
		);
	});

	// scopeGroups.ts:36 canonicalizes a member's Group scope before it is shown and saved
	// (settingsMemberAccessWorkspace.svelte.ts:122).
	it('canonical scope is an idempotent antichain that covers exactly the same groups', () => {
		const forestWithSelection = groupForest.chain((groups) =>
			fc.tuple(
				fc.constant(groups),
				fc.subarray([...groups.map((group) => group.id), 'unknown-group'], { minLength: 0 })
			)
		);
		fc.assert(
			fc.property(forestWithSelection, ([groups, ids]) => {
				const tree = scopeTree(groups);
				const canonical = tree.canonical(ids);
				const covered = (roots: readonly string[]) =>
					[...new Set(roots.filter((id) => tree.has(id)).flatMap((id) => [...subtreeOf(groups, id)]))].toSorted();
				expect(covered(canonical)).toEqual(covered(ids));
				for (const a of canonical)
					for (const b of canonical) if (a !== b) expect(subtreeOf(groups, a).has(b), `${a} contains ${b}`).toBe(false);
				expect(tree.canonical(canonical)).toEqual(canonical);
			})
		);
	});

	// membersSettings.server.ts:343 sorts each invitation into Waiting on them or history. Domain: every stored
	// status plus an unknown one x expiry absent, past, exactly now, future.
	it('PROVEN by exhaustion: an invitation is actionable exactly when pending and unexpired, and only actionable ones can be resent', async () => {
		const statuses = ['pending', 'accepted', 'declined', 'revoked', 'expired', 'blocked', 'mystery'];
		const expiries = [undefined, '2026-08-01T12:00:00.000Z', NOW.toISOString(), '2026-08-10T12:00:00.000Z'];
		const rows = [...every<string | undefined>(statuses, expiries)].map(([status, expiresAt], index) => ({
			row: invitationSource(`invite-${index}`, status!, expiresAt),
			status: status!,
			lapsed: expiresAt !== undefined && Date.parse(expiresAt) <= NOW.getTime()
		}));
		const section = buildMembersSettingsSection({
			currentMemberRole: 'owner',
			canManageMembers: true,
			isAdmin: true,
			members: [],
			invitations: rows.map(({ row }) => row),
			closedInvitations: Promise.resolve([]),
			groups: [],
			disabledFeatures: [],
			now: NOW
		});
		const history = new Map((await section.invitationHistory).map((row) => [row.id, row.lifecycleStatus]));
		const actionable = new Map(section.invitations.map((row) => [row.id, row]));
		for (const { row, status, lapsed } of rows) {
			const id = String(row.id);
			expect(actionable.has(id) !== history.has(id), id).toBe(true);
			expect(actionable.has(id), id).toBe(status === 'pending' && !lapsed);
			if (actionable.has(id)) expect(actionable.get(id)!.canResend, id).toBe(true);
			if (history.has(id)) {
				const expected = status === 'pending' ? 'expired' : status === 'mystery' ? 'closed' : status;
				expect(history.get(id), id).toBe(expected);
			}
		}
	});

	// settingsMemberAccessModel.ts:39 picks which closed invitations get a Reinvite action.
	it('reinvite offers at most one invitation per address, only expired ones, never for an address already waiting', () => {
		const email = fc.constantFrom('a@x.mil', 'A@x.mil', 'b@x.mil', 'c@x.mil');
		const history = fc.array(
			fc.record({
				email,
				lifecycleStatus: fc.constantFrom('expired', 'accepted', 'declined', 'revoked', 'blocked', 'closed')
			}),
			{ maxLength: 10 }
		);
		fc.assert(
			fc.property(history, fc.array(email, { maxLength: 3 }), (rows, waiting) => {
				const withIds = rows.map((row, index) => ({ ...row, id: `i${index}` }));
				const ids = reinvitableInvitationIds(withIds, waiting);
				const picked = ids.map((id) => withIds.find((row) => row.id === id)!);
				const addresses = picked.map((row) => row.email.toLowerCase());
				expect(new Set(addresses).size).toBe(addresses.length);
				for (const row of picked) {
					expect(row.lifecycleStatus).toBe('expired');
					expect(waiting.map((address) => address.toLowerCase())).not.toContain(row.email.toLowerCase());
					expect(withIds.find((other) => other.email.toLowerCase() === row.email.toLowerCase())).toBe(row);
				}
			})
		);
	});

	// inviteAddresses.ts:8 turns the pasted invite box into the addresses the invite action sends.
	it('parseInviteAddresses recovers every pasted address once, lowercased, in first-seen order', () => {
		const local = fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9._+-]{0,8}$/);
		const address = fc.tuple(local, fc.constantFrom('army.mil', 'Example.COM', 'x.io')).map(([l, d]) => `${l}@${d}`);
		const displayName = fc.stringMatching(/^[A-Za-z][A-Za-z .']{0,12}$/);
		const entry = fc.oneof(
			address.map((a) => ({ address: a, text: a })),
			fc.tuple(displayName, address).map(([name, a]) => ({ address: a, text: `${name} <${a}>` })),
			fc.tuple(displayName, address).map(([name, a]) => ({ address: a, text: `"${name}, Jr" <${a}>` }))
		);
		fc.assert(
			fc.property(fc.array(fc.tuple(entry, fc.constantFrom(',', ';', '\n', ', ', ' ;\n'))), (entries) => {
				const text = entries.map(([e, separator]) => `${e.text}${separator}`).join('');
				const expected = [...new Set(entries.map(([e]) => e.address.toLowerCase()))];
				expect(parseInviteAddresses(text)).toEqual(expected);
			})
		);
	});

	// url.ts:47 guards /org/<slug>. A slug equal to a static sibling of [orgId] would be unreachable, because
	// SvelteKit routes the static directory first. Domain: every directory in src/routes/org.
	it('PROVEN by exhaustion: no valid organization slug shadows a static route under /org', () => {
		const staticSegments = readdirSync('src/routes/org', { withFileTypes: true })
			.filter((entry) => entry.isDirectory() && !entry.name.startsWith('[') && !entry.name.startsWith('('))
			.map((entry) => entry.name);
		expect(staticSegments.length).toBeGreaterThan(0);
		for (const segment of staticSegments) expect(() => validateOrganizationUrlSlug(segment), segment).toThrow();
	});

	// url.ts:47 and url.ts:37: the route resolves a segment as an id when it looks like a UUID, else as a slug.
	it('a valid slug is stable under revalidation, never parses as an organization id, and becomes the preferred segment', () => {
		const slugish = fc.oneof(
			fc.stringMatching(/^[ a-zA-Z0-9-]{0,52}$/),
			fc.tuple(fc.uuid(), fc.boolean()).map(([uuid, upper]) => (upper ? uuid.toUpperCase() : uuid)),
			fc.constantFrom('new', 'Admin', ' alpha-company ', 'a--b', '-ab', 'ab-')
		);
		fc.assert(
			fc.property(slugish, (input) => {
				let slug: string;
				try {
					slug = validateOrganizationUrlSlug(input);
				} catch {
					return;
				}
				expect(validateOrganizationUrlSlug(slug)).toBe(slug);
				expect(isOrganizationIdSegment(slug)).toBe(false);
				expect(slug.length).toBeGreaterThanOrEqual(3);
				expect(slug.length).toBeLessThanOrEqual(48);
				expect(getPreferredOrganizationUrlSegment({ id: crypto.randomUUID(), urlSlug: slug })).toBe(slug);
			}),
			{ numRuns: 5_000 }
		);
	});

	// settingsMemberAccessWorkspace.svelte.ts:141 orders the Members list: owners first, then by email.
	it('the members list order does not depend on the order rows arrive in, for distinct lowercase emails', () => {
		const member = fc.record({
			email: fc.stringMatching(/^[a-z0-9]{1,6}@x\.mil$/),
			membershipRole: fc.constantFrom('owner', 'admin', 'member')
		});
		const roster = fc
			.uniqueArray(member, { selector: (m) => m.email, maxLength: 12 })
			.chain((rows) => fc.tuple(fc.constant(rows), fc.shuffledSubarray(rows, { minLength: rows.length })));
		fc.assert(
			fc.property(roster, ([rows, shuffled]) => {
				const order = (members: typeof rows) =>
					new SettingsMemberAccessWorkspace({
						members: members as unknown as SettingsMemberRow[],
						groups: [],
						isOwner: true,
						offLanes: []
					}).members.map((m) => m.email);
				const ordered = order(rows);
				expect(order(shuffled)).toEqual(ordered);
				const roles = ordered.map((email) => rows.find((m) => m.email === email)!.membershipRole);
				expect(roles.toSorted((a, b) => Number(b === 'owner') - Number(a === 'owner'))).toEqual(roles);
			})
		);
	});

	// accountSetupLinks.server.ts:306 says a link revoked by cleanup is expired and one revoked manually is
	// revoked. accessRequestSetupState.server.ts:57 calls every revoked latest link 'replaced', and
	// membersSettings.server.ts:238 counts 'replaced' as a credential in hand. The cleanup cron
	// (accountSetupLinks.server.ts:664) writes exactly this row for every unclaimed link that lapsed.
	it("a lapsed setup link's invite flips to Waiting on them once cleanup retires its link", () => {
		const lapsed = setupLink({ expires_at: PAST });
		const retired = setupLink({ expires_at: PAST, revoked_at: NOW.toISOString(), revocation_reason: 'cleanup' });
		const classify = (latestLink: AccessRequestSetupLink) =>
			classifyAccessRequestSetupState({
				status: 'approved',
				setupCompletedAt: null,
				latestLink,
				latestDelivery: delivery('sent'),
				now: NOW
			});
		const funnel = (setupState: AccessRequestSetupState) =>
			buildMembersSettingsSection({
				currentMemberRole: 'owner',
				canManageMembers: true,
				isAdmin: true,
				members: [],
				invitations: [
					{
						id: 'invite-1',
						email: 'invitee@example.com',
						role: 'member',
						status: 'pending',
						created_at: '2026-08-01T09:00:00Z',
						expires_at: FUTURE,
						member_preset: 'editor',
						capability_overrides: {},
						access_scope_kind: 'organization',
						access_scope_group_ids: []
					}
				],
				closedInvitations: Promise.resolve([]),
				invitationSetupStates: new Map([['invite-1', setupState]]),
				groups: [],
				disabledFeatures: [],
				now: NOW
			}).invitations[0].funnelStatus;
		expect(funnel(classify(lapsed))).toBe('setup_email_failed');
		expect(funnel(classify(retired))).toBe('waiting_on_them');
	});
});
