import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccessRequestSetupState } from '$features/identity/index.server';
import type { OrganizationSettingsInvitationDeliveryRow, SettingsAccessSourceRow } from './organizationSettingsTypes';
import {
	buildMembersSettingsSection,
	loadMembersSettings,
	type BuildMembersSettingsDataInput
} from './membersSettings.server';

const NOW = new Date('2026-08-04T12:00:00Z');

const LOCKED_FUNNEL_LABELS = [
	'Invitation email failed',
	"Setup email didn't reach them",
	'Waiting on them',
	'Waiting on them to accept'
];

const PLATFORM_ONLY_SETUP_VOCABULARY: AccessRequestSetupState[] = [
	'delivery_failed',
	'delivery_pending',
	'claimed',
	'replaced'
];

function invitationRow(overrides: Partial<SettingsAccessSourceRow> = {}): SettingsAccessSourceRow {
	return {
		id: 'invite-1',
		email: 'invitee@example.com',
		role: 'member',
		status: 'pending',
		created_at: '2026-08-01T09:00:00Z',
		expires_at: '2026-08-15T09:00:00Z',
		member_preset: 'editor',
		capability_overrides: {},
		access_scope_kind: 'organization',
		access_scope_group_ids: [],
		...overrides
	};
}

function memberRow(overrides: Partial<SettingsAccessSourceRow> = {}): SettingsAccessSourceRow {
	return {
		id: 'member-1',
		organization_id: 'org-1',
		user_id: 'user-1',
		email: 'member@example.com',
		role: 'member',
		created_at: '2026-07-01T09:00:00Z',
		member_preset: 'editor',
		capability_overrides: {},
		access_scope_kind: 'organization',
		access_scope_group_ids: [],
		...overrides
	};
}

function deliveryRow(
	overrides: Partial<OrganizationSettingsInvitationDeliveryRow> = {}
): OrganizationSettingsInvitationDeliveryRow {
	return {
		id: 'delivery-1',
		invitation_id: 'invite-1',
		status: 'sent',
		attempt_count: 1,
		last_error: null,
		updated_at: '2026-08-01T09:01:00Z',
		sent_at: '2026-08-01T09:01:00Z',
		...overrides
	};
}

function buildSection(overrides: Partial<BuildMembersSettingsDataInput> = {}) {
	return buildMembersSettingsSection({
		currentMemberRole: 'owner',
		canManageMembers: true,
		isAdmin: true,
		members: [],
		invitations: [invitationRow()],
		closedInvitations: Promise.resolve([]),
		invitationDeliveries: [deliveryRow()],
		groups: [],
		disabledFeatures: [],
		now: NOW,
		...overrides
	});
}

describe('members settings invitation funnel status', () => {
	it('keeps platform setup-state vocabulary out of the shaped section', () => {
		for (const setupState of PLATFORM_ONLY_SETUP_VOCABULARY) {
			const section = buildSection({ invitationSetupStates: new Map([['invite-1', setupState]]) });

			expect(JSON.stringify(section)).not.toContain(setupState);
		}
	});

	it('carries no renew URL onto the invitation row', () => {
		const section = buildSection({ invitationSetupStates: new Map([['invite-1', 'delivery_failed']]) });

		expect(JSON.stringify(section)).not.toContain('/auth/renew-invite');
	});
});

function makeLoadContext(
	lookup: Parameters<typeof loadMembersSettings>[0]['organizationInvitationSetupStateLookup']
): Parameters<typeof loadMembersSettings>[0] {
	return {
		auth: { orgId: 'org-1', role: 'owner', canManageMembers: true },
		disabledFeatures: [],
		organizationSettings: {
			listMemberAccess: vi.fn(async () => [memberRow()]),
			listMemberNames: vi.fn(async () => []),
			listInvitations: vi.fn(async () => [invitationRow()]),
			listInvitationDeliveries: vi.fn(async () => [deliveryRow()])
		},
		organizationInvitationSetupStateLookup: lookup
	};
}

describe('members settings setup-state lookup degradation', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(NOW);
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it('still renders the members screen when the setup-state lookup fails', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		const context = makeLoadContext({
			findSetupStateByInvitationId: vi.fn().mockRejectedValue(new Error('service role unavailable'))
		});

		const data = await loadMembersSettings(context, {
			isAdmin: true,
			groups: Promise.resolve([]),
			closedInvitations: Promise.resolve([])
		});

		expect(data.sections.members.invitations).toHaveLength(1);
		expect(LOCKED_FUNNEL_LABELS).toContain(data.sections.members.invitations[0].funnelStatusLabel);
	});

	it('logs a failed setup-state lookup without the key value its message quotes', async () => {
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		const context = makeLoadContext({
			findSetupStateByInvitationId: vi.fn().mockRejectedValue(new Error('Key (name)=(Test Group) already exists.'))
		});

		await loadMembersSettings(context, {
			isAdmin: true,
			groups: Promise.resolve([]),
			closedInvitations: Promise.resolve([])
		});

		expect(logged).toHaveBeenCalledWith('[members-settings]', {
			operation: 'loadInvitationSetupStates',
			organizationId: 'org-1',
			error: 'Key (name)=[?] already exists.'
		});
	});
});

describe('members settings section shaping', () => {
	it('keeps stored levels in lanes the unit turned off but counts only the area changes in effect', () => {
		const section = buildSection({
			members: [
				memberRow({ member_preset: 'operator', capability_overrides: { training: 'view', personnel: 'view' } })
			],
			disabledFeatures: ['training', 'evaluations', 'lossesAndAwards']
		});

		expect(section.offLanes).toEqual(['training', 'ratingScheme']);
		expect(section.rows[0].access.capabilityMap.training).toBe('view');
		expect(section.rows[0].overriddenCapabilityLabels).toEqual(['Personnel: View']);
	});

	it('reads a member whose only Groups were deleted as scoped to no groups, and names the Groups that remain', () => {
		const section = buildSection({
			groups: [{ id: 'alpha', name: 'Alpha', parentId: null, memberCount: 3 }],
			members: [
				memberRow({ id: 'orphan', access_scope_kind: 'groups', access_scope_group_ids: ['deleted-group'] }),
				memberRow({ id: 'mixed', access_scope_kind: 'groups', access_scope_group_ids: ['deleted-group', 'alpha'] })
			]
		});

		expect(section.rows.map((row) => [row.id, row.scopeDisplayLabel])).toEqual([
			['orphan', 'No groups'],
			['mixed', 'Alpha']
		]);
	});

	it('withholds invite and access management from members who cannot manage members', () => {
		const section = buildSection({ currentMemberRole: 'member', canManageMembers: false, isAdmin: false });

		expect(section.canInvite).toBe(false);
		expect(section.canManageMemberAccess).toBe(false);
	});
});
