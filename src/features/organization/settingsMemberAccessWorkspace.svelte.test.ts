import { describe, expect, it } from 'vitest';
import {
	createCapabilityMap,
	type DurableFeatureLane,
	type MembershipRole,
	type MemberPreset
} from '$lib/access/memberAccessShape';
import type { SettingsMemberRow } from './memberSettingsTypes';
import { ALL_GROUPS, createSettingsMemberAccessWorkspace } from './settingsMemberAccessWorkspace.svelte';

function member(
	id: string,
	email: string,
	membershipRole: MembershipRole,
	access: Partial<SettingsMemberRow['access']> = {},
	storedLevels?: SettingsMemberRow['storedLevels']
): SettingsMemberRow {
	return {
		id,
		organizationId: 'org-1',
		userId: `user-${id}`,
		email,
		membershipRole,
		createdAt: '2026-04-01T00:00:00Z',
		access: {
			memberPreset: 'editor' as MemberPreset,
			capabilityMap: createCapabilityMap('configure'),
			scopeSet: { kind: 'organization' },
			organizationGovernanceActions: [],
			...access
		},
		storedLevels: storedLevels ?? access.capabilityMap ?? createCapabilityMap('configure'),
		name: null,
		scopeDisplayLabel: 'Whole unit',
		overriddenCapabilityLabels: []
	};
}

const operator = member('op', 'op@example.com', 'member', {
	memberPreset: 'operator',
	capabilityMap: { ...createCapabilityMap('operate'), training: 'view' },
	scopeSet: { kind: 'groups', groupIds: ['g-1'] }
});

function makeWorkspace(
	options: Partial<{ members: SettingsMemberRow[]; isOwner: boolean; offLanes: DurableFeatureLane[] }> = {}
) {
	return createSettingsMemberAccessWorkspace({
		members: options.members ?? [operator],
		groups: [
			{ id: 'g-1', name: 'HQ PLT', parentId: null, memberCount: 3 },
			{ id: 'g-2', name: '1st PLT', parentId: null, memberCount: 2 },
			{ id: 'g-2-sq', name: '1st Squad', parentId: 'g-2', memberCount: 4 },
			{ id: 'g-2-sq-a', name: 'Alpha Team', parentId: 'g-2-sq', memberCount: 5 }
		],
		isOwner: options.isOwner ?? true,
		offLanes: options.offLanes ?? []
	});
}

describe('settings member access workspace', () => {
	it('opens a draft of the saved access and never opens one for the owner', () => {
		const workspace = makeWorkspace({ members: [operator, member('o', 'owner@example.com', 'owner')] });

		workspace.open(member('o', 'owner@example.com', 'owner'));
		expect(workspace.draft).toBeNull();

		workspace.open(operator);
		expect(workspace.draft).toEqual({
			memberId: 'op',
			role: 'member',
			preset: 'operator',
			levels: { ...createCapabilityMap('operate'), training: 'view' },
			scope: { kind: 'groups', groupIds: ['g-1'] }
		});
		expect(workspace.changeCount).toBe(0);
		expect(workspace.areaChangeCount).toBe(1);
		expect(workspace.presetGap('training')).toBe('Operator gives Update');
		expect(workspace.presetGap('calendar')).toBeNull();
	});

	it('snaps the lanes to a new preset and restores the saved levels on the saved preset', () => {
		const workspace = makeWorkspace();
		workspace.open(operator);

		workspace.setPreset('viewer');

		expect(workspace.draft?.levels).toEqual(createCapabilityMap('view'));
		expect(workspace.areaChangeCount).toBe(0);
		expect(workspace.changeCount).toBe(6);

		workspace.setPreset('operator');

		expect(workspace.draft?.levels).toEqual({ ...createCapabilityMap('operate'), training: 'view' });
		expect(workspace.changeCount).toBe(0);
	});

	it('keeps the stored level on a lane the unit turned off and leaves it out of every count', () => {
		const workspace = makeWorkspace({ offLanes: ['training'] });
		workspace.open(operator);
		expect(workspace.areaChangeCount).toBe(0);
		expect(workspace.presetGap('training')).toBeNull();

		workspace.setLevel('training', 'none');
		workspace.setPreset('editor');

		expect(workspace.draft?.levels).toEqual({ ...createCapabilityMap('configure'), training: 'view' });
		expect(workspace.areaChangeCount).toBe(0);
		expect(workspace.changeCount).toBe(6);
	});

	it('lets only owners change the role', () => {
		const workspace = makeWorkspace({ isOwner: false });
		workspace.open(operator);

		workspace.setRole('admin');

		expect(workspace.draft?.role).toBe('member');
	});

	it('starts Selected groups empty and saves only the roots of what is picked', () => {
		const workspace = makeWorkspace({ members: [member('m', 'm@example.com', 'member')] });
		workspace.open(member('m', 'm@example.com', 'member'));

		workspace.setScopeKind('groups');
		expect(workspace.draft?.scope).toEqual({ kind: 'groups', groupIds: [] });

		workspace.setScopeGroups(['g-2-sq-a', 'g-1', 'g-2-sq']);

		expect(workspace.draft?.scope).toEqual({ kind: 'groups', groupIds: ['g-1', 'g-2-sq'] });
		expect(workspace.groupName('g-2-sq-a')).toBe('1st PLT › 1st Squad › Alpha Team');
		expect(workspace.changeCount).toBe(1);
	});

	it('opens a stored scope as its roots without counting the cleanup as a change', () => {
		const stale = member('s', 's@example.com', 'member', {
			scopeSet: { kind: 'groups', groupIds: ['g-2-sq-a', 'g-deleted', 'g-2-sq'] }
		});
		const workspace = makeWorkspace({ members: [stale] });

		workspace.open(stale);

		expect(workspace.draft?.scope).toEqual({ kind: 'groups', groupIds: ['g-2-sq'] });
		expect(workspace.changeCount).toBe(0);
	});

	it('treats Whole unit and the group picks in the invite select as exclusive', () => {
		const workspace = makeWorkspace();
		expect(workspace.inviteGroupsValue).toEqual([ALL_GROUPS]);
		expect(workspace.inviteGroupsLabel).toBe('Whole unit');

		workspace.setInviteGroups([ALL_GROUPS, 'g-1']);
		expect(workspace.invite.groupIds).toEqual(['g-1']);
		expect(workspace.inviteGroupsLabel).toBe('HQ PLT');

		workspace.setInviteGroups(['g-1', 'g-2', 'g-2-sq-a']);
		expect(workspace.invite.groupIds).toEqual(['g-1', 'g-2']);
		expect(workspace.inviteGroupsLabel).toBe('2 Groups');

		workspace.setInviteGroups(['g-1', 'g-2', ALL_GROUPS]);
		expect(workspace.invite.groupIds).toEqual([]);

		workspace.setInviteGroups(['g-2']);
		workspace.setInviteGroups([]);
		expect(workspace.inviteGroupsValue).toEqual([ALL_GROUPS]);
	});

	it('keeps the addresses to retry with the access they were sent with', () => {
		const workspace = makeWorkspace();
		workspace.invite = { emails: 'a@example.com, bad', role: 'member', preset: 'operator', groupIds: ['g-1'] };

		workspace.resetInvite(['bad', 'busy@example.com']);

		expect(workspace.invite).toEqual({
			emails: 'bad\nbusy@example.com',
			role: 'member',
			preset: 'operator',
			groupIds: ['g-1']
		});
	});
});
