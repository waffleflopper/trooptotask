import type { GroupCoverage } from '$lib/access/memberAccessShape';
import type { GroupPersistence, SelfPinPersistence } from './contracts';
import { buildGroupTree } from './groupTree';

export function visibleGroupIds(scopeSet: GroupCoverage, requestedIds?: string[]): string[] | undefined {
	if (scopeSet.kind === 'organization') return requestedIds;
	if (!requestedIds) return [...scopeSet.groupIds];
	return requestedIds.filter((id) => scopeSet.groupIds.includes(id));
}

export async function listReaderPinnedGroupIds(ctx: {
	auth: { scopeSet: GroupCoverage };
	selfPins: Pick<SelfPinPersistence, 'listGroupIds'>;
}): Promise<string[]> {
	return ctx.auth.scopeSet.kind === 'organization' ? ctx.selfPins.listGroupIds() : [];
}

export function listGroupCatalog(ctx: { groups: Pick<GroupPersistence, 'listCatalog'> }) {
	return ctx.groups.listCatalog();
}

export async function listScopeGroups(ctx: { groups: Pick<GroupPersistence, 'listCatalog' | 'countActiveMembers'> }) {
	const [catalog, counts] = await Promise.all([ctx.groups.listCatalog(), ctx.groups.countActiveMembers()]);
	return buildGroupTree(catalog).ordered.map((group) => ({
		id: group.id,
		name: group.name,
		parentId: group.parentId,
		memberCount: counts.get(group.id) ?? 0
	}));
}
