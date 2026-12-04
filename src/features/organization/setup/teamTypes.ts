import type { ScopeGroup, SettingsPendingInvitationRow } from '../memberSettingsTypes';

export interface SetupTeamData {
	canInvite: boolean;
	isOwner: boolean;
	groups: ScopeGroup[];
	invitations: SettingsPendingInvitationRow[];
}
