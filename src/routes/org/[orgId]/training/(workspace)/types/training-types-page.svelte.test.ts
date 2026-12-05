// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TrainingTypesRoute from './trainingTypesRoute.test.svelte';
import { trainingWorkspaceLane } from '$features/training';
import type { TrainingWorkspaceResult } from '$features/training/contracts';
import type { Personnel } from '$features/personnel/contracts';
import type { TrainingType } from '$features/training/contracts';

vi.mock('$features/app-shell', () => {
	const capabilityRank = ['none', 'view', 'operate', 'configure'];
	const capabilityMap = {
		calendar: 'configure',
		personnel: 'configure',
		training: 'configure',
		onboarding: 'configure',
		members: 'configure',
		criticalTasks: 'configure',
		ratingScheme: 'configure',
		reports: 'configure'
	};
	const hasCapability = (feature: string, action: string) => {
		const value = capabilityMap[feature as keyof typeof capabilityMap];
		if (Array.isArray(value)) return value.includes(action);
		const actualRank = capabilityRank.indexOf(value);
		const requiredRank = capabilityRank.indexOf(action);
		return requiredRank >= 0 && actualRank >= requiredRank;
	};

	return {
		getAppShellContext: () => ({
			orgId: 'org-1',
			orgName: 'Test Unit',
			userId: 'user-1',
			role: 'owner',
			isOwner: true,
			isAdmin: false,
			isPrivileged: true,
			capabilityMap,
			hasCapability,
			scopeSet: { kind: 'organization' },
			affordanceForFeatureAction: () => ({
				allowed: true,
				visible: true,
				disabled: false,
				reason: 'allowed:capability',
				explanation: '',
				decision: {}
			})
		})
	};
});

function makeDeferredBootstrap(
	roster: Personnel[] | Promise<Personnel[]> = [],
	types: TrainingType[] = []
): TrainingWorkspaceResult {
	const deferredItems = Promise.resolve([]);
	const data = {
		personnel: deferredItems,
		groups: deferredItems,
		trainingTypes: deferredItems,
		trainingViews: deferredItems,
		personnelTrainings: deferredItems,
		pinnedGroups: deferredItems
	};

	return {
		laneKey: 'training',
		data,
		hydration: {
			orgId: 'org-1',
			confirmedChangesByTab: {},
			personnel: { snapshotKey: 'personnel:1', items: roster },
			groups: { snapshotKey: 'groups:1', items: data.groups },
			trainingTypes: { snapshotKey: 'types:1', items: types },
			trainingViews: { snapshotKey: 'views:1', items: data.trainingViews },
			personnelTrainings: { snapshotKey: 'trainings:1', items: data.personnelTrainings },
			pinnedGroups: { snapshotKey: 'pinned:1', items: data.pinnedGroups }
		}
	};
}

const personnel: Personnel[] = [
	{
		id: 'person-1',
		rank: 'SGT',
		lastName: 'Smith',
		firstName: 'Jane',
		mos: '68W',
		clinicRole: 'Medic',
		groupId: 'group-1',
		groupName: 'Alpha'
	}
] as Personnel[];

const trainingType: TrainingType = {
	id: 'type-1',
	name: 'CPR',
	description: null,
	expirationMonths: 12,
	warningDaysYellow: 60,
	warningDaysOrange: 30,
	appliesToRoles: [],
	appliesToMos: [],
	appliesToRanks: [],
	excludedRoles: [],
	excludedMos: [],
	excludedRanks: [],
	color: '#22c55e',
	sortOrder: 0,
	expirationDateOnly: false,
	canBeExempted: false,
	exemptPersonnelIds: [],
	isOptional: false,
	archivedAt: null
};

describe('training types page', () => {
	const resetLane = () => Object.values(trainingWorkspaceLane).forEach((store) => store.unload());
	beforeEach(resetLane);

	afterEach(() => {
		cleanup();
		resetLane();
	});

	it('returns to loading at once when the Organization changes', async () => {
		const view = render(TrainingTypesRoute, {
			props: {
				data: {
					shell: { org: { id: 'org-1' } },
					training: { data: Promise.resolve(makeDeferredBootstrap(personnel, [trainingType])) }
				} as never
			}
		});
		await screen.findByRole('button', { name: 'CPR' });

		await view.rerender({
			data: {
				shell: { org: { id: 'org-2' } },
				training: { data: new Promise<TrainingWorkspaceResult>(() => {}) }
			} as never
		});

		expect(screen.getByRole('status', { name: 'Loading training types' })).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'CPR' })).toBeNull();
	});
});
