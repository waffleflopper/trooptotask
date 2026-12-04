import { scopeTree, type ScopeTree } from './scopeGroups';
import {
	CAPABILITY_LEVEL_LABELS,
	TARGET_MEMBER_PRESET_CAPABILITIES,
	type CapabilityLevel,
	type CapabilityMap,
	type DurableFeatureLane,
	type MemberPreset,
	type ScopeSet,
	type StoredMemberPreset
} from '$lib/access/memberAccessShape';
import { defaultMemberAccessForRole } from '$lib/access/memberAccessCommands';
import type { ScopeGroup, SettingsMemberRow } from './memberSettingsTypes';
import {
	SETTINGS_ACCESS_LANES,
	SETTINGS_ACCESS_OPTIONS,
	SETTINGS_GOVERNANCE_ROLE_OPTIONS,
	presetAreaAccess,
	type EditableMembershipRole,
	type EditablePreset,
	type PresetAreaAccess
} from './settingsMemberAccessConstants';

export type { EditableMembershipRole, EditablePreset };

export interface SettingsMemberAccessData {
	members: SettingsMemberRow[];
	groups: ScopeGroup[];
	isOwner: boolean;
	offLanes: DurableFeatureLane[];
}

export interface MemberAccessDraft {
	memberId: string;
	role: EditableMembershipRole;
	preset: EditablePreset;
	levels: CapabilityMap;
	scope: ScopeSet;
}

export interface InviteDraft {
	emails: string;
	role: EditableMembershipRole;
	preset: EditablePreset;
	groupIds: string[];
}

export const ALL_GROUPS = 'all';

const PRESET_LABELS: Record<MemberPreset, string> = {
	editor: 'Editor',
	operator: 'Operator',
	viewer: 'Viewer',
	custom: 'Custom'
};

export function accessLabel(member: Pick<SettingsMemberRow, 'membershipRole' | 'access'>): string {
	if (member.membershipRole === 'owner') return 'Owner';
	if (member.membershipRole === 'admin') return 'Admin';
	return PRESET_LABELS[member.access.memberPreset];
}

export function presetLabel(preset: EditablePreset): string {
	return PRESET_LABELS[preset];
}

export function presetHelper(preset: EditablePreset): string {
	return SETTINGS_ACCESS_OPTIONS.find((option) => option.value === preset)?.helper ?? '';
}

export function roleHelper(role: EditableMembershipRole): string {
	return SETTINGS_GOVERNANCE_ROLE_OPTIONS.find((option) => option.value === role)?.helper ?? '';
}

export function memberInitials(email: string | null | undefined): string {
	return (email?.trim() || 'Member')
		.split(/[^a-zA-Z0-9]+/)
		.filter(Boolean)
		.slice(0, 2)
		.map((part) => part[0]?.toUpperCase())
		.join('');
}

export function memberRowInitials(member: Pick<SettingsMemberRow, 'email' | 'name'>): string {
	const { firstName, lastName } = member.name ?? {};
	const named = [firstName, lastName].flatMap((part) => (part?.trim() ? [part.trim()[0].toUpperCase()] : []));
	return named.length > 0 ? named.join('') : memberInitials(member.email);
}

function adminDraft(memberId: string): MemberAccessDraft {
	const { memberPreset, scopeSet } = defaultMemberAccessForRole('admin');
	return {
		memberId,
		role: 'admin',
		preset: memberPreset,
		levels: TARGET_MEMBER_PRESET_CAPABILITIES[memberPreset],
		scope: scopeSet
	};
}

function editablePreset(memberPreset: MemberPreset): StoredMemberPreset {
	return memberPreset === 'custom' ? 'editor' : memberPreset;
}

function savedDraft(
	member: SettingsMemberRow,
	offLanes: readonly DurableFeatureLane[],
	tree: ScopeTree
): MemberAccessDraft {
	return {
		memberId: member.id,
		role: member.membershipRole === 'admin' ? 'admin' : 'member',
		preset: editablePreset(member.access.memberPreset),
		levels: Object.fromEntries(
			SETTINGS_ACCESS_LANES.map(({ id }) => [
				id,
				offLanes.includes(id) ? member.storedLevels[id] : member.access.capabilityMap[id]
			])
		) as CapabilityMap,
		scope:
			member.access.scopeSet.kind === 'groups'
				? { kind: 'groups', groupIds: tree.canonical(member.access.scopeSet.groupIds) }
				: { kind: 'organization' }
	};
}

function sameScope(a: ScopeSet, b: ScopeSet): boolean {
	if (a.kind !== b.kind) return false;
	if (a.kind === 'organization' || b.kind === 'organization') return true;
	return [...a.groupIds].sort().join(',') === [...b.groupIds].sort().join(',');
}

export class SettingsMemberAccessWorkspace {
	readonly #getData: () => SettingsMemberAccessData;

	#sheet = $state<{ memberId: string; draft: MemberAccessDraft | null } | null>(null);
	invite = $state<InviteDraft>({ emails: '', role: 'member', preset: 'editor', groupIds: [] });
	filter = $state('');
	readonly #tree = $derived(scopeTree(this.#data.groups));
	readonly #members = $derived(
		[...this.#data.members].sort((a, b) => {
			if (a.membershipRole === 'owner' && b.membershipRole !== 'owner') return -1;
			if (b.membershipRole === 'owner' && a.membershipRole !== 'owner') return 1;
			return (a.email ?? '').localeCompare(b.email ?? '', undefined, { sensitivity: 'base' });
		})
	);

	constructor(data: SettingsMemberAccessData | (() => SettingsMemberAccessData)) {
		this.#getData = typeof data === 'function' ? data : () => data;
	}

	get scopeTree(): ScopeTree {
		return this.#tree;
	}

	get #data(): SettingsMemberAccessData {
		return this.#getData();
	}

	get members(): SettingsMemberRow[] {
		return this.#members;
	}

	get draft(): MemberAccessDraft | null {
		return this.#sheet?.draft ?? null;
	}

	get visibleMembers(): SettingsMemberRow[] {
		const query = this.filter.trim().toLowerCase();
		const members = this.members;
		return query
			? members.filter((member) => `${member.name?.text ?? ''} ${member.email ?? ''}`.toLowerCase().includes(query))
			: members;
	}

	get editingMember(): SettingsMemberRow | null {
		const memberId = this.#sheet?.memberId;
		return memberId ? (this.#data.members.find((member) => member.id === memberId) ?? null) : null;
	}

	isOff(lane: DurableFeatureLane): boolean {
		return this.#data.offLanes.includes(lane);
	}

	groupName(groupId: string): string {
		return this.#tree.path(groupId);
	}

	open(member: SettingsMemberRow): void {
		if (member.membershipRole === 'owner') return;
		this.#sheet = { memberId: member.id, draft: savedDraft(member, this.#data.offLanes, this.#tree) };
	}

	openName(member: SettingsMemberRow): void {
		this.#sheet = { memberId: member.id, draft: null };
	}

	close(): void {
		this.#sheet = null;
	}

	setRole(role: EditableMembershipRole): void {
		if (this.draft && this.#data.isOwner) this.draft.role = role;
	}

	setPreset(preset: EditablePreset): void {
		const member = this.editingMember;
		if (!this.draft || !member) return;
		const saved = savedDraft(member, this.#data.offLanes, this.#tree);
		const levels = preset === saved.preset ? saved.levels : TARGET_MEMBER_PRESET_CAPABILITIES[preset];
		this.draft.preset = preset;
		this.draft.levels = Object.fromEntries(
			SETTINGS_ACCESS_LANES.map(({ id }) => [id, this.isOff(id) ? saved.levels[id] : levels[id]])
		) as CapabilityMap;
	}

	setLevel(lane: DurableFeatureLane, level: CapabilityLevel): void {
		if (this.draft && !this.isOff(lane)) this.draft.levels[lane] = level;
	}

	setScopeKind(kind: ScopeSet['kind']): void {
		if (!this.draft || this.draft.scope.kind === kind) return;
		this.draft.scope = kind === 'groups' ? { kind: 'groups', groupIds: [] } : { kind: 'organization' };
	}

	setScopeGroups(groupIds: readonly string[]): void {
		const scope = this.draft?.scope;
		if (scope?.kind === 'groups') scope.groupIds = this.#tree.canonical(groupIds);
	}

	presetGap(lane: DurableFeatureLane): string | null {
		const draft = this.draft;
		if (!draft || this.isOff(lane)) return null;
		const presetLevel = TARGET_MEMBER_PRESET_CAPABILITIES[draft.preset][lane];
		return draft.levels[lane] === presetLevel
			? null
			: `${presetLabel(draft.preset)} gives ${CAPABILITY_LEVEL_LABELS[presetLevel]}`;
	}

	get areaChangeCount(): number {
		return SETTINGS_ACCESS_LANES.filter(({ id }) => this.presetGap(id) !== null).length;
	}

	get changeCount(): number {
		const member = this.editingMember;
		const draft = this.draft;
		if (!draft || !member) return 0;
		const saved = savedDraft(member, this.#data.offLanes, this.#tree);
		const next = draft.role === 'admin' ? adminDraft(draft.memberId) : draft;
		return [
			next.role !== saved.role,
			next.preset !== saved.preset,
			!sameScope(next.scope, saved.scope),
			...SETTINGS_ACCESS_LANES.map(({ id }) => !this.isOff(id) && next.levels[id] !== saved.levels[id])
		].filter(Boolean).length;
	}

	setInviteGroups(values: readonly string[]): void {
		const hadAll = this.invite.groupIds.length === 0;
		const groupIds = this.#tree.canonical(values.filter((value) => value !== ALL_GROUPS));
		this.invite.groupIds = !hadAll && values.includes(ALL_GROUPS) ? [] : groupIds;
	}

	get inviteGroupsValue(): string[] {
		return this.invite.groupIds.length === 0 ? [ALL_GROUPS] : this.invite.groupIds;
	}

	get inviteGroupsLabel(): string {
		const ids = this.invite.groupIds;
		if (ids.length === 0) return 'Whole unit';
		return ids.length === 1 ? this.groupName(ids[0]) : `${ids.length} Groups`;
	}

	get invitePresetAccess(): PresetAreaAccess[] {
		return presetAreaAccess(this.invite.preset, this.#data.offLanes);
	}

	resetInvite(retry: readonly string[] = []): void {
		this.invite =
			retry.length > 0
				? { ...this.invite, emails: retry.join('\n') }
				: { emails: '', role: 'member', preset: this.invite.preset, groupIds: [] };
	}
}

export function createSettingsMemberAccessWorkspace(
	data: SettingsMemberAccessData | (() => SettingsMemberAccessData)
): SettingsMemberAccessWorkspace {
	return new SettingsMemberAccessWorkspace(data);
}
