import { describe, expect, it } from 'vitest';
import type { ScopeGroup } from './memberSettingsTypes';
import { scopeTree } from './scopeGroups';

const groups: ScopeGroup[] = [
	{ id: 'plt2', name: '2nd Platoon', parentId: null, memberCount: 2 },
	{ id: 'hq', name: 'HQ', parentId: null, memberCount: 4 },
	{ id: 'sq1', name: '1st Squad', parentId: 'plt2', memberCount: 1 },
	{ id: 'alpha', name: 'Alpha Team', parentId: 'sq1', memberCount: 6 },
	{ id: 'bravo', name: 'Bravo Team', parentId: 'sq1', memberCount: 5 },
	{ id: 'sq2', name: '2nd Squad', parentId: 'plt2', memberCount: 3 }
];

describe('scopeTree', () => {
	const tree = scopeTree(groups);

	it('keeps only the roots of a selection, in tree order, and drops unknown ids', () => {
		expect(tree.canonical(['alpha', 'hq', 'sq1', 'gone'])).toEqual(['sq1', 'hq']);
		expect(tree.canonical(['bravo', 'alpha'])).toEqual(['alpha', 'bravo']);
		expect(tree.canonical(['plt2', 'bravo', 'sq2'])).toEqual(['plt2']);
	});
});
