import { describe, expect, it } from 'vitest';
import { createCapabilityMap } from '$lib/access/memberAccessShape';
import { getOrgBreadcrumbs, getOrgNavigation } from './orgNavigation';

const ORG_ID = 'org-1';
const navigation = getOrgNavigation(ORG_ID, createCapabilityMap('configure'), []);

describe('org navigation', () => {
	it('names every top-level destination the same in the sidebar and the breadcrumb', () => {
		for (const item of navigation) {
			const crumbs = getOrgBreadcrumbs(item.href, 'Alpha Company', navigation);
			expect(crumbs.at(-1)?.label, item.id).toBe(item.label);
		}
	});

	it('gives every top-level destination one visible name', () => {
		const labels = navigation.map((item) => item.label);
		expect(new Set(labels).size).toBe(labels.length);
		expect(labels.every((label) => label.trim().length > 0)).toBe(true);
	});
});
