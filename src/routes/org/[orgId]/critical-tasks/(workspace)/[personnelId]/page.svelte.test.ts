// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PersonnelDetailRoute from './personnelDetailRoute.test.svelte';
import { criticalTasksWorkspaceLane } from '$features/critical-tasks';
import type { CriticalTasksWorkspaceResult, IctTask, PersonnelIctCompletion } from '$features/critical-tasks/contracts';

const { mockOrgContext } = vi.hoisted(() => ({
	mockOrgContext: {
		orgId: 'org-1',
		orgName: 'Test Unit',
		userId: 'user-1',
		role: 'owner',
		isOwner: true,
		isAdmin: false,
		isPrivileged: true,
		capabilityMap: {
			calendar: 'configure',
			personnel: 'configure',
			training: 'configure',
			criticalTasks: 'configure',
			onboarding: 'configure',
			ratingScheme: 'configure'
		},
		scopeSet: { kind: 'organization' },
		affordanceForFeatureAction(action: { owner: { lane: string }; requiredCapability: string; accessMode: string }) {
			const levels = ['none', 'view', 'operate', 'configure'];
			const actual = this.capabilityMap[action.owner.lane as keyof typeof this.capabilityMap] ?? 'none';
			const hasCapability = levels.indexOf(actual) >= levels.indexOf(action.requiredCapability);
			return {
				allowed: hasCapability,
				visible: hasCapability,
				disabled: !hasCapability,
				reason: hasCapability ? 'allowed:capability' : 'denied:missing-capability',
				explanation: '',
				decision: {}
			};
		}
	}
}));

vi.mock('$features/app-shell', () => ({
	getAppShellContext: () => mockOrgContext
}));

const activeTask: IctTask = {
	id: 'task-1',
	taskCode: '181-105-1001',
	title: 'Perform tactical combat casualty care',
	description: null,
	mos: ['68W'],
	expirationMonths: 12,
	sortOrder: 0,
	archivedAt: null,
	createdAt: '2026-04-01T12:00:00Z'
};

const activeCompletion: PersonnelIctCompletion = {
	id: 'completion-1',
	personnelId: 'person-1',
	ictTaskId: 'task-1',
	completedAt: '2026-04-01',
	validationMethod: 'Lecture',
	validatedBy: 'SFC Observer',
	notes: null,
	loggedBy: 'user-1',
	createdAt: '2026-04-01T12:00:00Z'
};

function workspace(
	ictTasks: IctTask[],
	completions: PersonnelIctCompletion[] | Promise<PersonnelIctCompletion[]>
): CriticalTasksWorkspaceResult {
	return {
		laneKey: 'critical-tasks',
		data: {
			settings: { defaultExpirationMonths: 12, expiringSoonWarningDays: 60 },
			personnel: [],
			groups: [],
			pinnedGroups: [],
			ictTasks,
			personnelIctCompletions: completions
		},
		hydration: {
			orgId: 'org-1',
			confirmedChangesByTab: {},
			personnel: { snapshotKey: 'personnel', items: [] },
			groups: { snapshotKey: 'groups', items: [] },
			pinnedGroups: { snapshotKey: 'pins', items: [] },
			ictTasks: { snapshotKey: 'ict-tasks', items: ictTasks },
			personnelIctCompletions: { snapshotKey: 'completions', items: completions }
		}
	} as CriticalTasksWorkspaceResult;
}

function renderRoute(criticalTasks: CriticalTasksWorkspaceResult) {
	const data = {
		orgId: 'org-1',
		shell: { org: { id: 'org-1' } },
		breadcrumbLabel: 'SGT Smith, Jane',
		criticalTasks: { data: criticalTasks },
		criticalTasksPersonnelHistory: {
			personnel: {
				id: 'person-1',
				rank: 'SGT',
				firstName: 'Jane',
				lastName: 'Smith',
				mos: '68W',
				clinicRole: 'Medic',
				groupId: 'group-alpha',
				groupName: 'Alpha'
			},
			rows: []
		}
	};
	return render(PersonnelDetailRoute, { props: { data: data as never } });
}

describe('critical tasks personnel detail route', () => {
	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
		Object.values(criticalTasksWorkspaceLane).forEach((store) => store.unload());
	});

	it('shows a loading state until the Critical Tasks workspace has filled its stores', () => {
		renderRoute(workspace([activeTask], new Promise<PersonnelIctCompletion[]>(() => {})));

		expect(screen.getByRole('status', { name: 'Loading Critical Tasks' })).toBeTruthy();
		expect(screen.queryByText('Applicable Critical Tasks')).toBeNull();
	});

	it('renders the personnel detail page once the shared critical task stores are hydrated', () => {
		renderRoute(workspace([activeTask], [activeCompletion]));

		expect(screen.getByText('Applicable Critical Tasks')).toBeTruthy();
		expect(screen.getByText('181-105-1001')).toBeTruthy();
	});
});
