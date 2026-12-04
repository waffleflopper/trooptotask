import type { MembershipRole } from '$lib/access/memberAccessShape';

export interface SettingsShellOrganizationSource {
	id: string;
	name: string | null;
	urlSlug: string | null;
	urlSegment: string;
}

export interface SettingsShell {
	organization: {
		id: string;
		name: string | null;
		urlSlug: string | null;
		urlSegment: string;
	};
	currentMember: {
		role: MembershipRole;
		isOwner: boolean;
		isAdmin: boolean;
		canManageMembers: boolean;
	};
}

export interface InvitationFollowUpCounts {
	deliveryFailed: number;
	expiringSoon: number;
}

export interface SettingsNavCounts {
	pendingInvitations: Promise<number>;
	pendingApprovals: Promise<number>;
	invitationsToFollowUp: Promise<InvitationFollowUpCounts>;
}

export const SETTINGS_GROUPS = ['Unit', 'Access', 'Records'] as const;

export type SettingsSkeletonBlock =
	| { kind: 'summary' }
	| { kind: 'rows'; heights: readonly number[]; rule?: 'destructive'; endRule?: boolean }
	| { kind: 'heading'; action?: boolean }
	| { kind: 'toolbar'; height: number }
	| { kind: 'filters' }
	| { kind: 'strip' }
	| { kind: 'list'; rows: number; height: number; header?: number; stacked?: { header: number; height: number } };

export interface SettingsPage {
	label: string;
	group: (typeof SETTINGS_GROUPS)[number] | null;
	ownerOnly: boolean;
	width: 'form' | 'table';
	skeleton: readonly SettingsSkeletonBlock[];
	subtitleLines?: 1;
}

export const SETTINGS_PAGES = {
	overview: {
		label: 'Overview',
		group: 'Unit',
		ownerOnly: false,
		width: 'form',
		skeleton: [{ kind: 'summary' }, { kind: 'rows', heights: [97, 97, 97, 97, 96], endRule: true }]
	},
	general: {
		label: 'General',
		group: 'Unit',
		ownerOnly: false,
		width: 'form',
		skeleton: [{ kind: 'rows', heights: [137, 137, 137, 136] }]
	},
	features: {
		label: 'Features',
		group: 'Unit',
		ownerOnly: false,
		width: 'form',
		skeleton: [{ kind: 'rows', heights: [197, 97, 97, 117, 97, 116], endRule: true }]
	},
	policies: {
		label: 'Policies',
		group: 'Unit',
		ownerOnly: false,
		width: 'form',
		skeleton: [{ kind: 'rows', heights: [169, 169, 168, 53] }]
	},
	ranks: {
		label: 'Ranks',
		group: 'Unit',
		ownerOnly: false,
		width: 'table',
		skeleton: [
			{ kind: 'heading' },
			{ kind: 'list', rows: 6, height: 45 },
			{ kind: 'heading', action: true },
			{ kind: 'toolbar', height: 56 },
			{ kind: 'list', rows: 5, height: 49, header: 40 }
		]
	},
	members: {
		label: 'Members',
		group: 'Access',
		ownerOnly: false,
		width: 'table',
		skeleton: [{ kind: 'strip' }, { kind: 'heading', action: true }, { kind: 'list', rows: 8, height: 61, header: 40 }]
	},
	approvals: {
		label: 'Approvals',
		group: 'Access',
		ownerOnly: false,
		width: 'form',
		skeleton: [{ kind: 'rows', heights: [45, 80, 80] }]
	},
	archives: {
		label: 'Archives',
		group: 'Records',
		ownerOnly: false,
		width: 'table',
		skeleton: [
			{ kind: 'heading', action: true },
			{ kind: 'list', rows: 4, height: 49, header: 40 }
		]
	},
	exports: {
		label: 'Exports',
		group: 'Records',
		ownerOnly: false,
		width: 'form',
		subtitleLines: 1,
		skeleton: [{ kind: 'rows', heights: [235, 97, 96] }]
	},
	logs: {
		label: 'Logs',
		group: 'Records',
		ownerOnly: false,
		width: 'table',
		skeleton: [
			{ kind: 'filters' },
			{ kind: 'list', rows: 6, height: 41, header: 40, stacked: { header: 49, height: 89 } }
		]
	},
	danger: {
		label: 'Danger zone',
		group: null,
		ownerOnly: true,
		width: 'form',
		subtitleLines: 1,
		skeleton: [{ kind: 'rows', heights: [117, 97, 163], rule: 'destructive' }]
	}
} as const satisfies Record<string, SettingsPage>;

export type SettingsPageKey = keyof typeof SETTINGS_PAGES;

export function buildSettingsShell(role: MembershipRole, organization: SettingsShellOrganizationSource): SettingsShell {
	const isOwner = role === 'owner';

	return {
		organization: {
			id: organization.id,
			name: organization.name,
			urlSlug: organization.urlSlug,
			urlSegment: organization.urlSegment
		},
		currentMember: {
			role,
			isOwner,
			isAdmin: role === 'admin',
			canManageMembers: isOwner || role === 'admin'
		}
	};
}
