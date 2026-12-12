import {
	DEFAULT_STRENGTH_FLOOR_PERCENT,
	type OrganizationOwnershipCandidateMembershipRow,
	type OrganizationPolicyWritePort,
	type OrganizationSettingsInvitationDeliveryRow,
	type OrganizationSettingsInvitationRow,
	type OrganizationSettingsMembershipRow,
	type OrganizationSettingsReader
} from './contracts';
import {
	loadOrganizationMemberLabels,
	toOrganizationPolicyColumns,
	type OrganizationMemberLabelReader,
	type OrganizationMemberLabelRow,
	type OrganizationUnitCountsPort
} from './index.server';
import { parseDisabledFeatures } from '$lib/access/featureSwitches';
import type { PolicyAuditSink } from '$lib/access/policyAuditSink';
import type { FixtureRowStore } from '$lib/server/adapters/test-support/inMemoryRows.types';

export function createStoreMemberLabelReader(store: FixtureRowStore): OrganizationMemberLabelReader {
	return {
		async findMembers(orgId, userIds) {
			const rows = await store.findMany<{
				user_id: string;
				email?: string | null;
				org_rank?: string | null;
				org_first_name?: string | null;
				org_last_name?: string | null;
			}>('organization_memberships', orgId, undefined, { inFilters: { user_id: userIds } });
			return rows.map((row): OrganizationMemberLabelRow => {
				const named = row.org_first_name != null || row.org_last_name != null;
				return {
					user_id: row.user_id,
					rank: named ? (row.org_rank ?? null) : null,
					first_name: named ? (row.org_first_name ?? null) : null,
					last_name: named ? (row.org_last_name ?? null) : null,
					email: row.email ?? null,
					name_source: named ? 'organization' : null
				};
			});
		}
	};
}

export function createInMemoryOrganizationSettingsReader(store: FixtureRowStore): OrganizationSettingsReader {
	async function findScalar(orgId: string, column: string) {
		const row = await store.findOne<Record<string, number | null>>('organizations', orgId.toLowerCase(), {}, column);
		return row?.[column];
	}
	return {
		async findCriticalTasksDefaults(orgId) {
			const row = await store.findOne<{
				critical_tasks_default_expiration_months?: number | null;
				critical_tasks_expiring_soon_warning_days?: number | null;
			}>(
				'organizations',
				orgId.toLowerCase(),
				{ id: orgId.toLowerCase() },
				'critical_tasks_default_expiration_months, critical_tasks_expiring_soon_warning_days'
			);
			return row
				? {
						defaultExpirationMonths: row.critical_tasks_default_expiration_months,
						expiringSoonWarningDays: row.critical_tasks_expiring_soon_warning_days
					}
				: null;
		},
		listMemberAccess: (orgId) =>
			store.findMany<OrganizationSettingsMembershipRow>('organization_memberships', orgId.toLowerCase(), undefined, {
				select:
					'id, organization_id, user_id, email, role, created_at, member_preset, capability_overrides, access_scope_kind, access_scope_group_ids',
				orderBy: [{ column: 'id', ascending: true }]
			}),
		listInvitations: async (orgId, status) =>
			(
				await store.findMany<OrganizationSettingsInvitationRow>(
					'organization_invitations',
					orgId.toLowerCase(),
					undefined,
					{
						select:
							'id, email, role, status, created_at, expires_at, accepted_at, declined_at, revoked_at, expired_at, blocked_at, member_preset, capability_overrides, access_scope_kind, access_scope_group_ids',
						orderBy: [
							{ column: 'created_at', ascending: false },
							{ column: 'id', ascending: true }
						]
					}
				)
			).filter((row) => (row.status === 'pending') === (status === 'pending')),
		listInvitationDeliveries: (orgId) =>
			store.findMany<OrganizationSettingsInvitationDeliveryRow>(
				'organization_invitation_email_outbox',
				orgId.toLowerCase(),
				undefined,
				{
					select: 'id, invitation_id, status, attempt_count, last_error, updated_at, sent_at',
					orderBy: [
						{ column: 'created_at', ascending: false },
						{ column: 'id', ascending: true }
					]
				}
			),
		listOwnershipCandidateMemberships: (orgId) =>
			store.findMany<OrganizationOwnershipCandidateMembershipRow>(
				'organization_memberships',
				orgId.toLowerCase(),
				undefined,
				{ select: 'id, user_id, email, role', orderBy: [{ column: 'id', ascending: true }] }
			),
		async listMemberNames(orgId) {
			const members = await store.findMany<{ user_id: string }>('organization_memberships', orgId.toLowerCase());
			return createStoreMemberLabelReader(store).findMembers(
				orgId.toLowerCase(),
				members.map((member) => member.user_id)
			);
		},
		findMemberLabels: (orgId, userIds) =>
			loadOrganizationMemberLabels(createStoreMemberLabelReader(store), orgId, userIds),
		async findPolicies(orgId) {
			const row = await store.findOne<{
				archive_retention_months?: number | null;
				loss_warning_window_days?: number | null;
				training_readiness_goal_percent: number;
				strength_floor_percent?: number;
			}>(
				'organizations',
				orgId.toLowerCase(),
				{},
				'archive_retention_months, loss_warning_window_days, training_readiness_goal_percent, strength_floor_percent'
			);
			return row
				? {
						archiveRetentionMonths: row.archive_retention_months,
						lossWarningWindowDays: row.loss_warning_window_days,
						trainingReadinessGoalPercent: row.training_readiness_goal_percent,
						strengthFloorPercent: row.strength_floor_percent ?? DEFAULT_STRENGTH_FLOOR_PERCENT
					}
				: null;
		},
		async findTrainingBriefingContext(orgId) {
			const row = await store.findOne<{ name: string; training_readiness_goal_percent: number }>(
				'organizations',
				orgId.toLowerCase(),
				{},
				'name, training_readiness_goal_percent'
			);
			return row ? { name: row.name, trainingReadinessGoalPercent: row.training_readiness_goal_percent } : null;
		},
		findArchiveRetentionMonths: (orgId) => findScalar(orgId, 'archive_retention_months'),
		findLossWarningWindowDays: (orgId) => findScalar(orgId, 'loss_warning_window_days'),
		findStorageCapBytes: (orgId) => findScalar(orgId, 'personnel_document_storage_cap_bytes'),
		async listUnexpiredPendingInvitations(orgId, now) {
			const [invitations, deliveries] = await Promise.all([
				store.findMany<{ id: string; email: string; expires_at: string | null }>(
					'organization_invitations',
					orgId.toLowerCase(),
					{ status: 'pending' },
					{
						select: 'id, email, status, expires_at',
						orderBy: [
							{ column: 'expires_at', ascending: true },
							{ column: 'id', ascending: true }
						]
					}
				),
				store.findMany<OrganizationSettingsInvitationDeliveryRow>(
					'organization_invitation_email_outbox',
					orgId.toLowerCase(),
					undefined,
					{
						select: 'id, invitation_id, status',
						orderBy: [
							{ column: 'created_at', ascending: false },
							{ column: 'id', ascending: true }
						]
					}
				)
			]);
			const latest = new Map<string, OrganizationSettingsInvitationDeliveryRow['status']>();
			for (const delivery of deliveries)
				if (!latest.has(delivery.invitation_id)) latest.set(delivery.invitation_id, delivery.status);
			return invitations
				.filter((row) => row.expires_at && new Date(row.expires_at).getTime() > now.getTime())
				.map((row) => ({
					id: row.id,
					email: row.email,
					expiresAt: row.expires_at as string,
					latestDeliveryStatus: latest.get(row.id) ?? null
				}));
		}
	};
}

export function createInMemoryOrganizationUnitCountsPort(
	store: FixtureRowStore,
	orgId: string,
	ratingScheme: { countEntries(): Promise<number> }
): OrganizationUnitCountsPort {
	return {
		async countRows({ table, archived }) {
			const { count } = await store.findManyWithCount(table, orgId, undefined, {
				select: 'id',
				limit: 0,
				...(archived === undefined ? {} : { isNull: { archived_at: !archived } })
			});
			return count ?? 0;
		},
		countRatingSchemeEntries: () => ratingScheme.countEntries()
	};
}

export function createInMemoryOrganizationPolicyWritePort(
	store: FixtureRowStore,
	audit: PolicyAuditSink
): OrganizationPolicyWritePort {
	return {
		async findFeatureSettings(orgId) {
			const row = await store.findOne<{ disabled_features?: string[]; strength_floor_percent?: number }>(
				'organizations',
				orgId.toLowerCase(),
				{},
				'disabled_features, strength_floor_percent'
			);
			return row
				? {
						disabledFeatures: parseDisabledFeatures(row.disabled_features),
						strengthFloorPercent: row.strength_floor_percent ?? DEFAULT_STRENGTH_FLOOR_PERCENT,
						storedDisabledFeatures: [...(row.disabled_features ?? [])]
					}
				: null;
		},
		async updatePolicies(orgId, changes, ifDisabledFeatures) {
			const row = await store.findOne<{ disabled_features?: string[]; strength_floor_percent?: number }>(
				'organizations',
				orgId.toLowerCase(),
				{}
			);
			const stored = row?.disabled_features ?? [];
			if (
				ifDisabledFeatures &&
				(stored.length !== ifDisabledFeatures.length || stored.some((key, index) => key !== ifDisabledFeatures[index]))
			)
				return { status: 'stale' };
			const previousStrengthFloorPercent = row?.strength_floor_percent ?? DEFAULT_STRENGTH_FLOOR_PERCENT;
			await store.updateById('organizations', orgId, toOrganizationPolicyColumns(changes));
			if (changes.disabledFeatures !== undefined)
				await audit.log({
					action: 'organization.settings_updated',
					resourceType: 'organization',
					resourceId: orgId,
					details: {
						...toOrganizationPolicyColumns(changes),
						previous_disabled_features: parseDisabledFeatures(stored),
						...(changes.strengthFloorPercent !== undefined
							? { previous_strength_floor_percent: previousStrengthFloorPercent }
							: {})
					}
				});
			return { status: 'saved' };
		}
	};
}
