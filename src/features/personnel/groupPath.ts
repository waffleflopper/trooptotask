import type { GroupTree } from './groupTree';

export const GROUP_PATH_SEPARATOR = ' / ';

export function groupExportPath(groups: GroupTree, id: string | null): string {
	if (id === null) return '';
	return groups.ordered
		.filter((group) => groups.contains(group.id, id))
		.map((group) => group.name)
		.join(GROUP_PATH_SEPARATOR);
}

export type GroupPathMatch =
	| { kind: 'found'; id: string }
	| { kind: 'ambiguous'; ids: readonly string[] }
	| { kind: 'missing' };

/**
 * The Group a cell names. The exported path matches exactly first, since Group names are unique per parent
 * case-sensitively and so each path is. Then a path typed loosely, then a bare name.
 */
export function resolveGroupPath(
	groups: GroupTree,
	text: string,
	normalize: (value: string) => string = (value) => value.trim().replace(/\s+/g, ' ').toLowerCase()
): GroupPathMatch {
	const wanted = normalize(text);
	const exact = text.trim();
	const entries = groups.ordered.map((group) => ({
		id: group.id,
		name: group.name,
		path: groupExportPath(groups, group.id)
	}));
	const tiers: ((entry: (typeof entries)[number]) => boolean)[] = [
		(entry) => entry.path === exact,
		(entry) => normalize(entry.path) === wanted,
		(entry) => normalize(entry.name) === wanted
	];
	for (const tier of tiers) {
		const ids = entries.filter(tier).map((entry) => entry.id);
		if (ids.length === 1) return { kind: 'found', id: ids[0] };
		if (ids.length > 1) return { kind: 'ambiguous', ids };
	}
	return { kind: 'missing' };
}
