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

export function resolveGroupPath(
	groups: GroupTree,
	text: string,
	normalize: (value: string) => string = (value) => value.trim().replace(/\s+/g, ' ').toLowerCase()
): GroupPathMatch {
	const wanted = normalize(text);
	const named = groups.ordered.filter((group) => normalize(group.name) === wanted);
	const answer = (ids: readonly string[]): GroupPathMatch =>
		ids.length === 1
			? { kind: 'found', id: ids[0] }
			: ids.length > 1
				? { kind: 'ambiguous', ids }
				: { kind: 'missing' };
	if (named.length > 0) return answer(named.map((group) => group.id));
	return answer(
		groups.ordered.filter((group) => normalize(groupExportPath(groups, group.id)) === wanted).map((group) => group.id)
	);
}
