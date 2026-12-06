import { describe, expect, it } from 'vitest';
import type { CapabilityMap } from '$lib/access/memberAccessShape';
import { accessGap, canMeetAccess, type HelpGuide, type HelpViewer } from './contracts';

function guide(id: string, overrides: Partial<HelpGuide> = {}): HelpGuide {
	return {
		id,
		title: id,
		summary: '',
		area: 'calendar',
		routes: [],
		keywords: [],
		lead: '',
		steps: [],
		...overrides
	};
}

const noAccess: CapabilityMap = {
	calendar: 'none',
	personnel: 'none',
	training: 'none',
	criticalTasks: 'none',
	onboarding: 'none',
	ratingScheme: 'none'
};

function viewer(overrides: Partial<HelpViewer> = {}): HelpViewer {
	return { role: 'member', capabilityMap: noAccess, scopeKind: 'organization', disabledFeatures: [], ...overrides };
}

describe('canMeetAccess', () => {
	const needsManage = guide('g', { access: { lane: 'calendar', level: 'configure' } });

	it('admits a guide with no requirement', () => {
		expect(canMeetAccess(guide('open').access, viewer())).toBe(true);
	});

	it('compares the lane level the viewer holds with the level required', () => {
		expect(canMeetAccess(needsManage.access, viewer({ capabilityMap: { ...noAccess, calendar: 'view' } }))).toBe(false);
		expect(canMeetAccess(needsManage.access, viewer({ capabilityMap: { ...noAccess, calendar: 'operate' } }))).toBe(
			false
		);
		expect(canMeetAccess(needsManage.access, viewer({ capabilityMap: { ...noAccess, calendar: 'configure' } }))).toBe(
			true
		);
	});

	it('does not borrow access from another lane', () => {
		expect(canMeetAccess(needsManage.access, viewer({ capabilityMap: { ...noAccess, personnel: 'configure' } }))).toBe(
			false
		);
	});

	it('admits owners and admins to an admin-only guide but not members', () => {
		const adminOnly = guide('g', { access: { role: 'admin' } });
		expect(canMeetAccess(adminOnly.access, viewer({ role: 'owner' }))).toBe(true);
		expect(canMeetAccess(adminOnly.access, viewer({ role: 'admin' }))).toBe(true);
		expect(canMeetAccess(adminOnly.access, viewer({ role: 'member' }))).toBe(false);
	});
});

describe('whole-unit access', () => {
	const wholeUnit = guide('g', { access: { lane: 'calendar', level: 'configure', wholeUnit: true } });
	const manage = { ...noAccess, calendar: 'configure' } as const;

	it('admits a viewer whose access covers the whole unit', () => {
		expect(canMeetAccess(wholeUnit.access, viewer({ capabilityMap: manage, scopeKind: 'organization' }))).toBe(true);
	});

	it('refuses a viewer limited to Groups even with the lane level', () => {
		expect(canMeetAccess(wholeUnit.access, viewer({ capabilityMap: manage, scopeKind: 'groups' }))).toBe(false);
	});

	it('lets a guide without the requirement through for a group-limited viewer', () => {
		const plain = guide('g', { access: { lane: 'calendar', level: 'configure' } });
		expect(canMeetAccess(plain.access, viewer({ capabilityMap: manage, scopeKind: 'groups' }))).toBe(true);
	});
});

describe('accessGap', () => {
	const manage = { ...noAccess, calendar: 'configure' } as const;

	it('is undefined when the viewer meets the requirement or there is none', () => {
		expect(accessGap(undefined, viewer())).toBeUndefined();
		expect(accessGap({ lane: 'calendar', level: 'configure' }, viewer({ capabilityMap: manage }))).toBeUndefined();
	});

	it('reports a gap for a lane level the viewer lacks, and none for another lane they hold', () => {
		expect(accessGap({ lane: 'calendar', level: 'configure' }, viewer())).toBeDefined();
		expect(accessGap({ lane: 'training', level: 'operate' }, viewer({ capabilityMap: manage }))).toBeDefined();
		expect(accessGap({ lane: 'calendar', level: 'operate' }, viewer({ capabilityMap: manage }))).toBeUndefined();
	});

	it('reports a gap for a whole-unit requirement when the viewer lacks the level or is limited to Groups', () => {
		const access = { lane: 'calendar', level: 'configure', wholeUnit: true } as const;
		expect(accessGap(access, viewer())).toBeDefined();
		expect(accessGap(access, viewer({ capabilityMap: manage, scopeKind: 'groups' }))).toBeDefined();
		expect(accessGap(access, viewer({ capabilityMap: manage, scopeKind: 'organization' }))).toBeUndefined();
	});

	it('reports a gap for a role requirement the viewer does not hold', () => {
		expect(accessGap({ role: 'admin' }, viewer())).toBeDefined();
		expect(accessGap({ role: 'admin' }, viewer({ role: 'admin' }))).toBeUndefined();
		expect(accessGap({ role: 'owner' }, viewer({ role: 'admin' }))).toBeDefined();
		expect(accessGap({ role: 'owner' }, viewer({ role: 'owner' }))).toBeUndefined();
	});
});
