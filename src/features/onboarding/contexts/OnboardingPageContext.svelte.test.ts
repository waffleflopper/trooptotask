import { groupCoverageForTest } from '$lib/access/test-support/groupCoverage';
import { createClientAccess } from '$lib/access/clientAccess';
import { createCapabilityMap } from '$lib/access/memberAccessShape';
import { onboardingStore } from '../stores/onboarding.svelte';
import type { GroupCoverage } from '$lib/access/memberAccessShape';
import { afterEach, describe, it, expect, vi } from 'vitest';

const { invalidateMock } = vi.hoisted(() => ({
	invalidateMock: vi.fn()
}));

vi.mock('$app/navigation', () => ({
	goto: vi.fn(),
	invalidate: invalidateMock,
	invalidateAll: vi.fn()
}));

import { OnboardingPageContext } from './OnboardingPageContext.svelte';
import type { PersonnelOnboarding } from '../onboarding.types';
import type { StartOnboardingOutcome } from '../contracts';
import { personnelRosterSnapshots, personnelStore } from '$features/personnel';
import type { CapabilityMap } from '$lib/access/memberAccessShape';
import { settles } from '$lib/test-support/settles';

afterEach(() => {
	personnelRosterSnapshots.load([], 'org-test-reset');
	onboardingStore.load([], 'org-test-reset');
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

function makeOnboarding(overrides: Partial<PersonnelOnboarding> = {}): PersonnelOnboarding {
	return {
		id: 'ob-1',
		personnelId: 'p-1',
		startedAt: '2026-01-01T00:00:00Z',
		completedAt: null,
		cancelledAt: null,
		status: 'in_progress',
		steps: [],
		templateId: 'tpl-1',
		...overrides
	};
}

const baseCapabilityMap: CapabilityMap = {
	...createCapabilityMap('none'),
	personnel: 'view',
	onboarding: 'operate'
};

function makeOrgContext(capabilityMap: CapabilityMap = baseCapabilityMap) {
	return {
		orgId: 'org-1',
		orgUrlSegment: 'org-1',
		...createClientAccess({
			membershipRole: 'member',
			capabilityMap,
			scopeSet: groupCoverageForTest({ kind: 'groups', groupIds: ['g-1'] })
		})
	};
}

describe('Onboarding Personnel creation result', () => {
	it('drops an old-Organization create without adding it to the new roster', async () => {
		personnelRosterSnapshots.load([], 'org-a');
		let finishRequest!: (response: Response) => void;
		const response = new Promise<Response>((resolve) => {
			finishRequest = resolve;
		});
		vi.stubGlobal('fetch', () => response);
		const ctx = new OnboardingPageContext({ open: vi.fn() } as never, {
			orgId: 'org-a',
			orgUrlSegment: 'org-a',
			...createClientAccess({ membershipRole: 'owner', capabilityMap: createCapabilityMap('configure') })
		});
		const data = {
			rank: 'SPC',
			lastName: 'Synthetic',
			firstName: 'OldOrg',
			mos: '',
			clinicRole: '',
			groupId: null,
			groupName: ''
		};
		const pending = ctx.handleAddPerson(data);
		personnelRosterSnapshots.load([], 'org-b');
		finishRequest(Response.json({ ...data, id: 'created-in-a' }, { status: 201 }));
		expect(await settles(pending)).toBe(false);
		expect(personnelRosterSnapshots.orgId).toBe('org-b');
		expect(personnelStore.items).toEqual([]);
	});
});

describe('OnboardingPageContext policy affordances', () => {
	it('allows an Onboarding-only operator to start workflows without offering Personnel creation', () => {
		const onboardingOnly = new OnboardingPageContext(
			{ open: vi.fn() } as never,
			makeOrgContext({ ...createCapabilityMap('none'), onboarding: 'operate' })
		);
		expect(onboardingOnly.canManageWorkflows).toBe(true);
		expect(onboardingOnly.canAddPerson).toBe(false);

		const personnelAdmin = new OnboardingPageContext({ open: vi.fn() } as never, {
			orgId: 'org-1',
			orgUrlSegment: 'org-1',
			...createClientAccess({
				membershipRole: 'member',
				capabilityMap: { ...createCapabilityMap('none'), onboarding: 'operate', personnel: 'configure' },
				scopeSet: { kind: 'organization' }
			})
		});
		expect(personnelAdmin.canAddPerson).toBe(true);
	});

	it('offers the shared creation form to an Alpha Personnel configurator', () => {
		const ctx = new OnboardingPageContext({ open: vi.fn() } as never, {
			orgId: 'test-org',
			orgUrlSegment: 'test-org',
			...createClientAccess({
				membershipRole: 'member',
				capabilityMap: { ...createCapabilityMap('none'), onboarding: 'configure', personnel: 'configure' },
				scopeSet: groupCoverageForTest({ kind: 'groups', groupIds: ['alpha'] })
			})
		});
		expect(ctx.canAddPerson).toBe(true);
	});

	it('uses advisory Onboarding policy decisions instead of legacy permission flags', () => {
		const ctx = new OnboardingPageContext({ open: vi.fn() } as never, makeOrgContext());

		expect(ctx.canViewOnboarding).toBe(true);
		expect(ctx.canManageWorkflows).toBe(true);
		expect(ctx.canManageConfig).toBe(false);
	});

	it('requires Organization scope for the configuration navigation without borrowing other lanes', () => {
		for (const scopeSet of [
			{ kind: 'organization' },
			groupCoverageForTest({ kind: 'groups', groupIds: ['g-1'] }),
			groupCoverageForTest({ kind: 'groups', groupIds: [] })
		] satisfies GroupCoverage[]) {
			const context = new OnboardingPageContext({ open: vi.fn() } as never, {
				orgId: 'org-1',
				orgUrlSegment: 'org-1',
				...createClientAccess({
					membershipRole: 'member',
					capabilityMap: { ...createCapabilityMap('none'), onboarding: 'configure' },
					scopeSet
				})
			});
			expect(context.canManageConfig).toBe(scopeSet.kind === 'organization');
			expect(context.canViewOnboarding).toBe(true);
		}
	});

	it('checks per-personnel scope for onboarding record actions', () => {
		personnelRosterSnapshots.load(
			[
				{
					id: 'p-1',
					rank: 'SGT',
					firstName: 'Ada',
					lastName: 'Lovelace',
					mos: '',
					clinicRole: '',
					groupId: 'g-1',
					groupName: 'Alpha'
				},
				{
					id: 'p-2',
					rank: 'SGT',
					firstName: 'Grace',
					lastName: 'Hopper',
					mos: '',
					clinicRole: '',
					groupId: 'g-2',
					groupName: 'Bravo'
				}
			],
			'org-1'
		);
		const ctx = new OnboardingPageContext({ open: vi.fn() } as never, makeOrgContext());

		expect(ctx.canManageOnboarding(makeOnboarding({ personnelId: 'p-1' }))).toBe(true);
		expect(ctx.canManageOnboarding(makeOnboarding({ personnelId: 'p-2' }))).toBe(false);
	});
});

describe('OnboardingPageContext profileUrl', () => {
	function contextWith(personnel: 'operate' | 'configure') {
		personnelRosterSnapshots.load(
			[
				{
					id: 'p-1',
					rank: 'SGT',
					firstName: 'Ada',
					lastName: 'Lovelace',
					slug: 'ada-lovelace',
					mos: '',
					clinicRole: '',
					groupId: 'g-1',
					groupName: 'Alpha'
				},
				{
					id: 'p-2',
					rank: 'SGT',
					firstName: 'Grace',
					lastName: 'Hopper',
					slug: 'grace-hopper',
					mos: '',
					clinicRole: '',
					groupId: 'g-2',
					groupName: 'Bravo'
				}
			] as never,
			'org-1'
		);
		return new OnboardingPageContext(
			{ open: vi.fn() } as never,
			makeOrgContext({ ...createCapabilityMap('none'), onboarding: 'operate', personnel })
		);
	}

	it('hides the link from a Personnel operator because the record page reads sensitive records', () => {
		expect(contextWith('operate').profileUrl('p-1')).toBeNull();
	});

	it('offers the link to a Personnel configurator for Soldiers in their Group only', () => {
		const ctx = contextWith('configure');
		expect(ctx.profileUrl('p-1')).toBe('/org/org-1/personnel/ada-lovelace');
		expect(ctx.profileUrl('p-2')).toBeNull();
	});
});

describe('OnboardingPageContext onboarding actions', () => {
	it('returns outcomes only for a confirmed current-Organization request', async () => {
		onboardingStore.load([], 'org-1');
		const outcomes: StartOnboardingOutcome[] = [
			{ personnelId: 'p-1', outcome: 'started', onboarding: makeOnboarding() }
		];
		const start = vi
			.spyOn(onboardingStore, 'startOnboarding')
			.mockResolvedValueOnce(null)
			.mockResolvedValueOnce(outcomes);
		const ctx = new OnboardingPageContext({} as never, makeOrgContext());

		await expect(ctx.handleStartOnboarding(['p-1'], '2026-03-15', 'tpl-1')).resolves.toBeNull();
		await expect(ctx.handleStartOnboarding(['p-1'], '2026-03-15', 'tpl-1')).resolves.toBe(outcomes);

		expect(start).toHaveBeenLastCalledWith(['p-1'], '2026-03-15', 'tpl-1');
	});
});
