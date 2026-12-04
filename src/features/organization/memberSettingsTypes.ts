import type { DurableFeatureLane, MembershipRole } from '$lib/access/memberAccessShape';
import type { InviteAddressResult } from './inviteAddresses';
import type { SettingsInvitationAccessRow, SettingsMemberAccessRow } from './settingsMemberAccessModel';

export interface ScopeGroup {
	id: string;
	name: string;
	parentId: string | null;
	memberCount: number;
}

export interface SettingsMemberName {
	text: string;
	source: 'account' | 'organization';
	rank: string | null;
	firstName: string | null;
	lastName: string | null;
}

export type SettingsMemberRow = SettingsMemberAccessRow & {
	name: SettingsMemberName | null;
	scopeDisplayLabel: string;
	overriddenCapabilityLabels: string[];
};

export type SettingsInvitationFunnelStatus =
	| 'invitation_email_failed'
	| 'setup_email_failed'
	| 'waiting_on_them'
	| 'waiting_on_them_to_accept';

export type SettingsInvitationRow = SettingsInvitationAccessRow & {
	scopeDisplayLabel: string;
	deliveryStatus: 'not_sent' | 'pending' | 'sent' | 'failed' | 'sent_recording_failed';
	deliveryStatusLabel: string;
	deliveryAttemptCount: number;
	deliveryLastError: string | null;
	deliveryUpdatedAt: string | null;
	deliverySentAt: string | null;
	canResend: boolean;
};

export type SettingsPendingInvitationRow = SettingsInvitationRow & {
	funnelStatus: SettingsInvitationFunnelStatus;
	funnelStatusLabel: string;
	funnelStatusDetail: string;
	expiringSoon: boolean;
};

export type SettingsInvitationHistoryRow = SettingsInvitationAccessRow & {
	lifecycleStatus: 'accepted' | 'declined' | 'revoked' | 'expired' | 'blocked' | 'closed';
	lifecycleStatusLabel: string;
	lifecycleAt: string;
};

export type SettingsMembersSectionData = {
	rows: SettingsMemberRow[];
	invitations: SettingsPendingInvitationRow[];
	invitationHistory: Promise<SettingsInvitationHistoryRow[]>;
	groups: ScopeGroup[];
	offLanes: DurableFeatureLane[];
	canInvite: boolean;
	canManageMemberAccess: boolean;
};

export interface MembersSettingsData {
	currentMember: {
		role: MembershipRole;
		isOwner: boolean;
		isAdmin: boolean;
		canManageMembers: boolean;
	};
	sections: {
		members: SettingsMembersSectionData;
	};
}

export type MembersSettingsActionData = {
	[key: string]: unknown;
	inviteError?: string;
	inviteSuccess?: boolean;
	inviteMessage?: string;
	inviteResults?: InviteAddressResult[];
	memberError?: string;
	accessError?: string;
	accessSuccess?: boolean;
	nameError?: string;
	nameSuccess?: boolean;
	nameMembershipId?: string;
} | null;
