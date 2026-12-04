import type { AttentionTarget } from './personnelReadiness.types';

export type ReadinessItemKind = 'training' | 'critical-task';

export interface ReadinessDrawerTarget {
	kind: ReadinessItemKind;
	id: string | null;
}

const KINDS: readonly ReadinessItemKind[] = ['training', 'critical-task'];

function isKind(value: string | null): value is ReadinessItemKind {
	return KINDS.includes(value as ReadinessItemKind);
}

export function readinessDrawerFromSearch(search: URLSearchParams): ReadinessDrawerTarget | null {
	const item = search.get('item');
	if (item) {
		const separator = item.indexOf(':');
		const kind = item.slice(0, separator);
		const id = item.slice(separator + 1);
		if (separator > 0 && isKind(kind) && id) return { kind, id };
	}
	const add = search.get('add');
	return isKind(add) ? { kind: add, id: null } : null;
}

export function attentionTargetHref(target: AttentionTarget, paths: { person: string; org: string }): string {
	switch (target.tab) {
		case 'readiness':
			return `${paths.person}/readiness?${new URLSearchParams({ item: `${target.item.kind}:${target.item.id}` })}`;
		case 'evals':
			return `${paths.org}/evals?${new URLSearchParams({ entry: target.entryId })}`;
		case 'data-sheet':
			return `${paths.person}/data-sheet`;
	}
}
