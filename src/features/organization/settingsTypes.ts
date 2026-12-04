import type { FeatureKey } from '$lib/access/featureSwitches';
import type { OrganizationMemberLabelRow } from './memberNameTypes';
import type {
	OrganizationCriticalTasksDefaults,
	OrganizationSettingsMembershipRow,
	OrganizationSettingsInvitationRow,
	OrganizationSettingsInvitationDeliveryRow,
	OrganizationPendingInvitationFact,
	OrganizationOwnershipCandidateMembershipRow
} from './organizationSettingsTypes';

export interface OrganizationPolicySettings {
	archiveRetentionMonths?: number | null;
	lossWarningWindowDays?: number | null;
	trainingReadinessGoalPercent: number;
	strengthFloorPercent: number;
}

export interface OrganizationFeatureSettings {
	disabledFeatures: FeatureKey[];
	strengthFloorPercent: number;
	storedDisabledFeatures: readonly string[];
}

export interface OrganizationTrainingBriefingContext {
	name: string;
	trainingReadinessGoalPercent: number;
}

export interface OrganizationSettingsReader {
	findCriticalTasksDefaults(orgId: string): Promise<OrganizationCriticalTasksDefaults | null>;
	listMemberAccess(orgId: string): Promise<OrganizationSettingsMembershipRow[]>;
	listInvitations(orgId: string, status: 'pending' | 'closed'): Promise<OrganizationSettingsInvitationRow[]>;
	listInvitationDeliveries(orgId: string): Promise<OrganizationSettingsInvitationDeliveryRow[]>;
	listOwnershipCandidateMemberships(orgId: string): Promise<OrganizationOwnershipCandidateMembershipRow[]>;
	listMemberNames(orgId: string): Promise<OrganizationMemberLabelRow[]>;
	findMemberLabels(orgId: string, userIds: string[]): Promise<Map<string, string>>;
	findPolicies(orgId: string): Promise<OrganizationPolicySettings | null>;
	findTrainingBriefingContext(orgId: string): Promise<OrganizationTrainingBriefingContext | null>;
	findArchiveRetentionMonths(orgId: string): Promise<number | null | undefined>;
	findLossWarningWindowDays(orgId: string): Promise<number | null | undefined>;
	findStorageCapBytes(orgId: string): Promise<number | null | undefined>;
	listUnexpiredPendingInvitations(orgId: string, now: Date): Promise<OrganizationPendingInvitationFact[]>;
}

export interface OrganizationPolicyChanges {
	archiveRetentionMonths?: number;
	lossWarningWindowDays?: number;
	trainingReadinessGoalPercent?: number;
	personnelDocumentStorageCapBytes?: number;
	disabledFeatures?: FeatureKey[];
	strengthFloorPercent?: number;
}

export interface OrganizationPolicyWritePort {
	findFeatureSettings(orgId: string): Promise<OrganizationFeatureSettings | null>;
	updatePolicies(
		orgId: string,
		changes: OrganizationPolicyChanges,
		ifDisabledFeatures?: readonly string[]
	): Promise<PolicyWriteResult>;
}

export type PolicyWriteResult = { status: 'saved' } | { status: 'stale' } | { status: 'failed'; message: string };

export interface OrganizationSettingsInput {
	archiveRetentionMonths?: number;
	lossWarningWindowDays?: number;
	trainingReadinessGoalPercent?: number;
	personnelDocumentStorageCapMb?: number;
	featureSwitch?: FeatureSwitchChange;
	strengthFloorPercent?: number;
}

export interface FeatureSwitchChange {
	feature: FeatureKey;
	on: boolean;
}

export interface OrganizationRetentionConfiguration {
	id: string;
	retentionMonths?: number | null;
}

export interface OrganizationRetentionSettingsReader {
	listConfigurations(): Promise<OrganizationRetentionConfiguration[]>;
}
