import { groupCoverageForTest } from '$lib/access/test-support/groupCoverage';
import { createClientAccess, type ClientAccessFacts } from '$lib/access/clientAccess';
import { createCapabilityMap } from '$lib/access/memberAccessShape';
import { describe, it, expect } from 'vitest';
import { PersonnelPageContext } from './PersonnelPageContext.svelte';
import { ModalRegistry } from '$lib/utils/modalRegistry.svelte';
import type { PersonnelPageAccess } from '../contracts';
import type { Personnel } from '../personnel.types';

function makePerson(overrides: Partial<Personnel> = {}): Personnel {
	return {
		id: 'p1',
		firstName: 'John',
		lastName: 'Smith',
		rank: 'SGT',
		mos: '11B',
		clinicRole: 'Medic',
		groupId: null,
		groupName: '',
		archivedAt: null,
		...overrides
	};
}

function makeData(overrides: Record<string, unknown> = {}) {
	return {
		orgId: 'org1',
		asOf: '2026-04-14',
		orgName: 'Test Org',
		pinnedGroups: [] as string[],
		personnel: [] as Personnel[],
		awardTrackingAcknowledgedPersonnelIds: [] as string[],
		...overrides
	};
}

function makeModals(): ModalRegistry {
	return new ModalRegistry();
}

function makeOrg(overrides: Partial<PersonnelPageAccess> = {}): PersonnelPageAccess {
	return Object.assign(
		{},
		createClientAccess({ membershipRole: 'member', capabilityMap: createCapabilityMap('configure') }),
		overrides
	);
}

describe('PersonnelPageContext', () => {
	describe('permission flags', () => {
		it('lets scoped personnel operators view the roster and request archive only within their groups', () => {
			const org = createClientAccess({
				membershipRole: 'member',
				capabilityMap: {
					calendar: 'view',
					personnel: 'operate',
					training: 'view',
					criticalTasks: 'view',
					onboarding: 'operate',
					ratingScheme: 'view'
				},
				scopeSet: groupCoverageForTest({ kind: 'groups', groupIds: ['g1'] })
			});
			const ctx = new PersonnelPageContext(makeData(), makeModals(), org);

			expect(ctx.canViewRoster).toBe(true);
			expect(ctx.canArchivePersonnelRecord(makePerson({ groupId: 'g1' }))).toBe(true);
			expect(ctx.canArchivePersonnelRecord(makePerson({ groupId: 'g2' }))).toBe(false);
			expect(ctx.canArchivePersonnelRecord(makePerson({ groupId: null }))).toBe(false);
		});

		it('offers Manage Groups only to an Organization-wide Personnel configurer', () => {
			const configurer = (scopeSet: ClientAccessFacts['scopeSet']) =>
				new PersonnelPageContext(
					makeData(),
					makeModals(),
					createClientAccess({ membershipRole: 'member', capabilityMap: createCapabilityMap('configure'), scopeSet })
				);

			expect(configurer({ kind: 'organization' }).canManageGroups).toBe(true);
			expect(configurer(groupCoverageForTest({ kind: 'groups', groupIds: ['g1'] })).canManageGroups).toBe(false);
		});

		it('allows personnel configuration and archive actions with organization scope', () => {
			const org = createClientAccess({
				membershipRole: 'member',
				capabilityMap: {
					calendar: 'view',
					personnel: 'configure',
					training: 'view',
					criticalTasks: 'view',
					onboarding: 'view',
					ratingScheme: 'view'
				},
				scopeSet: { kind: 'organization' }
			});
			const ctx = new PersonnelPageContext(makeData(), makeModals(), org);

			expect(ctx.canAddPersonnel).toBe(true);
			expect(ctx.canImportPersonnel).toBe(true);
			expect(ctx.canArchivePersonnelRecord(makePerson())).toBe(true);
		});
	});

	it.each([
		{ personnel: 'configure' as const, groupIds: ['alpha'], allowed: true },
		{ personnel: 'operate' as const, groupIds: ['alpha'], allowed: true },
		{ personnel: 'configure' as const, groupIds: [] as string[], allowed: false }
	])(
		'offers creation to Operators and Configurers with nonempty Group scope (%j)',
		({ personnel, groupIds, allowed }) => {
			const ctx = new PersonnelPageContext(
				makeData(),
				makeModals(),
				createClientAccess({
					membershipRole: 'member',
					capabilityMap: {
						calendar: 'none',
						personnel,
						training: 'none',
						criticalTasks: 'none',
						onboarding: 'none',
						ratingScheme: 'none'
					},
					scopeSet: groupCoverageForTest({ kind: 'groups', groupIds })
				})
			);
			expect(ctx.canAddPersonnel).toBe(allowed);
		}
	);

	it.each([
		{ personnel: 'configure' as const, groupIds: ['alpha'], allowed: true },
		{ personnel: 'operate' as const, groupIds: ['alpha'], allowed: true },
		{ personnel: 'view' as const, groupIds: ['alpha'], allowed: false },
		{ personnel: 'configure' as const, groupIds: [] as string[], allowed: false }
	])('offers import according to its own capability and nonempty scope (%j)', ({ personnel, groupIds, allowed }) => {
		const ctx = new PersonnelPageContext(
			makeData(),
			makeModals(),
			createClientAccess({
				membershipRole: 'member',
				capabilityMap: {
					calendar: 'none',
					personnel,
					training: 'none',
					criticalTasks: 'none',
					onboarding: 'none',
					ratingScheme: 'none'
				},
				scopeSet: groupCoverageForTest({ kind: 'groups', groupIds })
			})
		);
		expect(ctx.canImportPersonnel).toBe(allowed);
	});

	it('uses refreshed Personnel grants and Group scope in the existing context', () => {
		let facts: ClientAccessFacts = {
			membershipRole: 'member',
			capabilityMap: { ...createCapabilityMap('none'), personnel: 'configure' },
			scopeSet: groupCoverageForTest({ kind: 'groups', groupIds: ['alpha'] })
		};
		const access = createClientAccess(() => facts);
		const ctx = new PersonnelPageContext(makeData(), makeModals(), access);
		expect(ctx.canAddPersonnel).toBe(true);
		expect(ctx.allowUnassignedPersonnel).toBe(false);
		expect(ctx.canManagePersonnelRecord(makePerson({ groupId: 'alpha' }))).toBe(true);
		facts = { ...facts, scopeSet: groupCoverageForTest({ kind: 'groups', groupIds: ['bravo'] }) };
		expect(ctx.canManagePersonnelRecord(makePerson({ groupId: 'alpha' }))).toBe(false);
		expect(ctx.canManagePersonnelRecord(makePerson({ groupId: 'bravo' }))).toBe(true);
		facts = { ...facts, capabilityMap: { ...createCapabilityMap('none'), personnel: 'view' } };
		expect(ctx.canViewRoster).toBe(true);
		expect(ctx.canAddPersonnel).toBe(false);
		expect(ctx.canImportPersonnel).toBe(false);
		expect(ctx.canManagePersonnelRecord(makePerson({ groupId: 'bravo' }))).toBe(false);
	});

	it.each([
		{ personnel: 'configure' as const, groupIds: ['alpha'], groupId: 'alpha', allowed: true },
		{ personnel: 'configure' as const, groupIds: ['alpha'], groupId: 'bravo', allowed: false },
		{ personnel: 'operate' as const, groupIds: ['alpha'], groupId: 'alpha', allowed: false },
		{ personnel: 'view' as const, groupIds: ['alpha'], groupId: 'alpha', allowed: false }
	])(
		'opens Personnel detail only with sensitive-record reading and record access (%j)',
		({ personnel, groupIds, groupId, allowed }) => {
			const ctx = new PersonnelPageContext(
				makeData(),
				makeModals(),
				createClientAccess({
					membershipRole: 'member',
					capabilityMap: { ...createCapabilityMap('none'), personnel },
					scopeSet: groupCoverageForTest({ kind: 'groups', groupIds })
				})
			);
			expect(ctx.canOpenPersonnelDetail(makePerson({ groupId }))).toBe(allowed);
		}
	);

	it('opens unassigned Personnel detail for an Organization-wide configurer', () => {
		const ctx = new PersonnelPageContext(makeData(), makeModals(), makeOrg());
		expect(ctx.canOpenPersonnelDetail(makePerson({ groupId: null }))).toBe(true);
	});

	describe('upcomingLossMap', () => {
		const IN_WINDOW = '2026-06-01';

		it('includes a person whose ETS is within the warning window', () => {
			const people = [makePerson({ id: 'p1', ets: IN_WINDOW })];
			const ctx = new PersonnelPageContext(makeData(), makeModals(), makeOrg(), people);
			const record = ctx.upcomingLossMap.get('p1');
			expect(record).toBeDefined();
			expect(record?.triggerType).toBe('ETS');
		});

		it('includes a person whose DEROS is within the warning window', () => {
			const people = [makePerson({ id: 'p1', deros: IN_WINDOW })];
			const ctx = new PersonnelPageContext(makeData(), makeModals(), makeOrg(), people);
			const record = ctx.upcomingLossMap.get('p1');
			expect(record).toBeDefined();
			expect(record?.triggerType).toBe('PCS / DEROS');
		});

		it('shows no loss flags and reports warnings unavailable when the window could not be read', () => {
			const people = [makePerson({ id: 'p1', ets: IN_WINDOW })];
			const ctx = new PersonnelPageContext(makeData({ lossWarningWindowDays: null }), makeModals(), makeOrg(), people);
			expect([...ctx.upcomingLossMap.keys()]).toEqual([]);
			expect(ctx.lossWarningsUnavailable).toBe(true);
		});

		it('flags an ETS 60 days out but not 61 under a stored 60-day window', () => {
			const people = [makePerson({ id: 'day-60', ets: '2026-06-13' }), makePerson({ id: 'day-61', ets: '2026-06-14' })];
			const ctx = new PersonnelPageContext(makeData({ lossWarningWindowDays: 60 }), makeModals(), makeOrg(), people);
			expect([...ctx.upcomingLossMap.keys()]).toEqual(['day-60']);
			expect(ctx.lossWarningsUnavailable).toBe(false);
		});

		it('uses 180 days as default window when lossWarningWindowDays is not in page data', () => {
			const people = [makePerson({ id: 'p1', ets: '2026-08-12' })];
			const ctx = new PersonnelPageContext(makeData(), makeModals(), makeOrg(), people);
			expect(ctx.upcomingLossMap.has('p1')).toBe(true);
		});

		it('keeps the upcoming-loss row but marks the award state acknowledged when the person is in the acknowledged list', () => {
			const people = [makePerson({ id: 'p1', ets: IN_WINDOW })];
			const ctx = new PersonnelPageContext(
				makeData({ awardTrackingAcknowledgedPersonnelIds: ['p1'] }),
				makeModals(),
				makeOrg(),
				people
			);
			const record = ctx.upcomingLossMap.get('p1');
			expect(record).toBeDefined();
			expect(record?.awardDueSoon).toBe(false);
			expect(record?.awardTrackingAcknowledged).toBe(true);
		});
	});

	describe('Group order', () => {
		const groups = [
			{ id: 'g-c', name: 'Charlie', sortOrder: 0, parentId: null, depth: 1 as const },
			{ id: 'g-b', name: 'Bravo', sortOrder: 1, parentId: null, depth: 1 as const },
			{ id: 'g-a', name: 'Alpha', sortOrder: 1, parentId: null, depth: 1 as const },
			{ id: 'g-d', name: 'Delta', sortOrder: 0, parentId: null, depth: 1 as const }
		];

		it('follows sort_order, then name, and orders the By Group view by it ahead of Unassigned', () => {
			const people = [
				makePerson({ id: 'u', groupName: '' }),
				...groups.map((group) => makePerson({ id: group.id, groupId: group.id, groupName: group.name }))
			];
			const ctx = new PersonnelPageContext(makeData(), makeModals(), makeOrg(), people, [], undefined, {
				orgId: 'org1',
				items: groups
			});

			expect(ctx.groupOrder.map((group) => group.id)).toEqual(['g-c', 'g-d', 'g-a', 'g-b']);
			expect(ctx.personnelByGroup.map((group) => group.group)).toEqual([
				'Charlie',
				'Delta',
				'Alpha',
				'Bravo',
				'Unassigned'
			]);
		});

		it("puts the viewer's pins first and ignores a catalog loaded for another Organization", () => {
			const people = groups.map((group) => makePerson({ id: group.id, groupId: group.id, groupName: group.name }));
			const pinned = new PersonnelPageContext(makeData(), makeModals(), makeOrg(), people, ['g-b'], undefined, {
				orgId: 'org1',
				items: groups
			});
			const foreign = new PersonnelPageContext(makeData(), makeModals(), makeOrg(), people, [], undefined, {
				orgId: 'org2',
				items: groups
			});

			expect(pinned.personnelByGroup.map((group) => group.group)).toEqual(['Bravo', 'Charlie', 'Delta', 'Alpha']);
			expect(foreign.groupOrder).toEqual([]);
		});
	});
});
