import { describe, expect, it } from 'vitest';
import { testCollectionSnapshots, testValueSnapshots } from '$lib/test-support/snapshotStores';
import type { Group } from '$features/personnel/contracts';
import type { Personnel } from '$features/personnel/contracts';
import { personnelRosterSnapshots, personnelStore } from '$features/personnel';
import type { TrainingType } from '$features/training/contracts';
import type {
	OnboardingTemplate,
	OnboardingTemplateStep,
	PersonnelOnboarding
} from '$features/onboarding/onboarding.types';
import type { OnboardingTemplatesSnapshot, OnboardingWorkspaceHydration } from './contracts';
import {
	createOnboardingWorkspaceHydrator,
	type OnboardingHydrationStores
} from './onboardingWorkspaceHydration.svelte';

function createStores() {
	return {
		personnelStore: testCollectionSnapshots<Personnel>(),
		groupsStore: testCollectionSnapshots<Group>(),
		trainingTypesStore: testCollectionSnapshots<TrainingType>(),
		onboardingTemplateStore: testValueSnapshots<OnboardingTemplatesSnapshot>({ templates: [], steps: [] }),
		onboardingStore: testCollectionSnapshots<PersonnelOnboarding>()
	} satisfies OnboardingHydrationStores;
}

describe('Onboarding workspace hydration adapter', () => {
	it('hydrates explicit Onboarding workspace targets through the adapter interface', async () => {
		const stores = createStores();
		const personnel = { id: 'p1', firstName: 'John', lastName: 'Smith' } as Personnel;
		const group = { id: 'g1', name: 'Alpha', sortOrder: 0 } as Group;
		const trainingType = { id: 'tt1', name: 'CPR' } as TrainingType;
		const template = {
			id: 'tpl1',
			orgId: 'org-1',
			name: 'Reception',
			description: null,
			createdAt: '2024-01-01'
		} as OnboardingTemplate;
		const step = {
			id: 'step1',
			templateId: 'tpl1',
			name: 'Sign in',
			description: null,
			stepType: 'checkbox',
			trainingTypeId: null,
			stages: null,
			sortOrder: 0
		} as OnboardingTemplateStep;
		const onboarding = {
			id: 'ob1',
			personnelId: 'p1',
			startedAt: '2024-01-01',
			completedAt: null,
			cancelledAt: null,
			status: 'in_progress',
			steps: [],
			templateId: 'tpl1'
		} as PersonnelOnboarding;
		const hydration: OnboardingWorkspaceHydration = {
			orgId: 'org-1',
			confirmedChangesByTab: {},
			personnel: { snapshotKey: 'personnel:1', items: [personnel] },
			groups: { snapshotKey: 'groups:1', items: [group] },
			trainingTypes: { snapshotKey: 'types:1', items: [trainingType] },
			onboardingTemplates: { snapshotKey: 'templates:1', items: { templates: [template], steps: [step] } },
			onboardings: { snapshotKey: 'onboardings:1', items: [onboarding] }
		};

		await createOnboardingWorkspaceHydrator().hydrate(hydration, stores);

		expect(stores.personnelStore.items).toEqual([personnel]);
		expect(stores.groupsStore.items).toEqual([group]);
		expect(stores.trainingTypesStore.items).toEqual([trainingType]);
		expect(stores.onboardingTemplateStore.items).toEqual({ templates: [template], steps: [step] });
		expect(stores.onboardingStore.items).toEqual([onboarding]);
		expect(stores.onboardingStore.orgId).toBe('org-1');
	});

	it('keeps a person added while a refresh streams when the older roster lands', async () => {
		const stores = { ...createStores(), personnelStore: personnelRosterSnapshots };
		const hydrator = createOnboardingWorkspaceHydrator();
		const shown = { id: 'p1', firstName: 'John', lastName: 'Smith' } as Personnel;
		const added = { id: 'p2', firstName: 'Ada', lastName: 'Jones' } as Personnel;
		const hydrationWith = (
			snapshotKey: string,
			items: Personnel[] | Promise<Personnel[]>
		): OnboardingWorkspaceHydration => ({
			orgId: 'org-1',
			confirmedChangesByTab: {},
			personnel: { snapshotKey, items },
			groups: { snapshotKey: 'groups', items: [] },
			trainingTypes: { snapshotKey: 'types', items: [] },
			onboardingTemplates: { snapshotKey: 'templates', items: { templates: [], steps: [] } },
			onboardings: { snapshotKey: 'onboardings', items: [] }
		});
		await hydrator.hydrate(hydrationWith('roster:1', [shown]), stores);

		let land!: (items: Personnel[]) => void;
		const refresh = new Promise<Personnel[]>((resolve) => (land = resolve));
		const pending = hydrator.hydrate(hydrationWith('roster:2', refresh), stores, { keepRows: true });
		personnelStore.mergeBatchResults([added]);
		land([shown]);
		await pending;

		expect(personnelStore.items.map((person) => person.id).sort()).toEqual(['p1', 'p2']);
		personnelStore.load([], '');
	});
});
