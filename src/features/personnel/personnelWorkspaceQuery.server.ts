import { POLICY_ACTION_CATALOG } from '$lib/access/policyEvaluator';
import { requireFeaturePolicy } from '$lib/access/index.server';
import type { FeatureKey } from '$lib/access/featureSwitches';
import { readLossWarningWindowDays } from '$features/organization/contracts';
import type { ConfirmedChangesByTab } from '$lib/stores/core';
import type { LaneSnapshot } from '$lib/utils/laneSnapshot';
import type { Personnel, PersonnelLookup } from './personnel.types';
import type {
	PersonnelCalendarStatusSnapshot,
	PersonnelRosterActor,
	PersonnelAwardAcknowledgementPort
} from './contracts';
import { loadRosterPersonnel } from './rosterRead.server';
import { listGroupCatalog, listReaderPinnedGroupIds } from './groupCatalog.server';
import type { OrganizationRankCatalogEntry } from './rankCatalogContracts';
import type { PersonnelRosterReader, GroupPersistence, SelfPinPersistence } from './contracts';
import { PERSONNEL_WORKSPACE_LANE_KEY, type PersonnelWorkspaceData, type PersonnelWorkspaceResult } from './contracts';

interface PersonnelWorkspaceQueryContext {
	auth: PersonnelRosterActor;
	roster: PersonnelRosterReader;
	groups: Pick<GroupPersistence, 'listCatalog'>;
	selfPins: Pick<SelfPinPersistence, 'listGroupIds'>;
	loadRankCatalog(): Promise<OrganizationRankCatalogEntry[]>;
	personnelAwardAcknowledgement?: PersonnelAwardAcknowledgementPort;
	disabledFeatures: readonly FeatureKey[];
}

/** Delivery supplies adjacent owners' reads using the admitted request context. */
export interface PersonnelWorkspaceSources {
	listStatusTypes(orgId: string): Promise<PersonnelCalendarStatusSnapshot[]>;
	loadLossWarningWindowDays(orgId: string): Promise<number | null | undefined>;
}

function toPersonnelLookup(rows: Personnel[]): PersonnelLookup[] {
	return rows.map((person) => ({
		id: person.id,
		rank: person.rank,
		lastName: person.lastName,
		firstName: person.firstName
	}));
}

function laneSnapshot<T>(items: T[]): LaneSnapshot<T[]> {
	return { snapshotKey: `resolved:${crypto.randomUUID()}`, items };
}

export async function loadPersonnelWorkspace(
	ctx: PersonnelWorkspaceQueryContext,
	sources: PersonnelWorkspaceSources,
	confirmedChangesByTab: ConfirmedChangesByTab
): Promise<PersonnelWorkspaceResult> {
	const orgId = ctx.auth.orgId;
	await requireFeaturePolicy(ctx, POLICY_ACTION_CATALOG.personnel.viewRoster, { kind: 'unscoped' }, 'personnel');
	if (!ctx.personnelAwardAcknowledgement) throw new Error('Personnel award acknowledgement port is required');

	const [personnel, groups, statusTypes, rankCatalog, pinnedGroups, lossWarningWindowDays, acknowledged] =
		await Promise.all([
			loadRosterPersonnel(ctx, { status: 'active' }),
			listGroupCatalog(ctx),
			sources.listStatusTypes(orgId),
			ctx.loadRankCatalog(),
			ctx.auth.userId ? listReaderPinnedGroupIds(ctx) : Promise.resolve([]),
			readLossWarningWindowDays(sources.loadLossWarningWindowDays(orgId)),
			ctx.disabledFeatures.includes('lossesAndAwards')
				? []
				: ctx.personnelAwardAcknowledgement.listAcknowledgedPersonnelIds(ctx.auth)
		]);

	const data: PersonnelWorkspaceData = {
		personnel,
		personnelLookup: toPersonnelLookup(personnel),
		groups,
		statusTypes,
		rankCatalog,
		pinnedGroups,
		lossWarningWindowDays,
		awardTrackingAcknowledgedPersonnelIds: acknowledged
	};

	return {
		laneKey: PERSONNEL_WORKSPACE_LANE_KEY,
		data,
		hydration: {
			orgId,
			confirmedChangesByTab,
			personnel: laneSnapshot(personnel),
			groups: laneSnapshot(groups),
			statusTypes: laneSnapshot(statusTypes),
			pinnedGroups: laneSnapshot(pinnedGroups)
		}
	};
}
