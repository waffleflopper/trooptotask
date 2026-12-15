import type { SupabaseClient } from '$lib/server/database';
import type { GroupCoverage } from '$lib/access/memberAccessShape';
import type { SignInRosterPersonnelLookupPort, SignInRosterPersonnelLookupRecord } from './contracts';
import { queryScopedPersonnelRows } from './scopedRosterQuery.server';

export function createSupabaseSignInRosterPersonnelLookupPort(
	getAdminClient: () => SupabaseClient
): SignInRosterPersonnelLookupPort {
	return {
		async findPersonnelForRosterSnapshot(
			orgId: string,
			scopeSet: GroupCoverage,
			personnelIds: string[]
		): Promise<SignInRosterPersonnelLookupRecord[]> {
			const rows = await queryScopedPersonnelRows(getAdminClient, orgId, scopeSet, {
				select: 'id, rank, last_name, first_name, group_id, groups:groups!personnel_organization_group_fkey(name)',
				status: 'all',
				ids: personnelIds
			});

			return rows.map((row) => {
				if (typeof row.id !== 'string') throw new Error('Personnel row has no id');
				return {
					id: row.id,
					rank: textOrNull(row.rank),
					lastName: textOrNull(row.last_name),
					firstName: textOrNull(row.first_name),
					groupId: textOrNull(row.group_id),
					groupName: groupNameForRow(row.groups)
				};
			});
		}
	};
}

function textOrNull(value: unknown): string | null {
	return typeof value === 'string' ? value : null;
}

function groupNameForRow(groups: unknown): string | null {
	for (const group of Array.isArray(groups) ? groups : [groups]) {
		if (typeof group === 'object' && group !== null && 'name' in group && typeof group.name === 'string') {
			return group.name;
		}
	}
	return null;
}
