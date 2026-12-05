// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CriticalTasksRoute from './criticalTasksRoute.test.svelte';
import { criticalTasksWorkspaceLane } from '$features/critical-tasks';
import type { CriticalTasksWorkspaceResult, IctTask, PersonnelIctCompletion } from '$features/critical-tasks/contracts';
import type { Group } from '$features/personnel/contracts';
import type { Personnel } from '$features/personnel/contracts';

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

const ictTask: IctTask = {
	id: 'task-1',
	taskCode: '181-105-1001',
	title: 'Perform tactical combat casualty care',
	description: null,
	mos: [],
	expirationMonths: null,
	sortOrder: 0,
	archivedAt: null,
	createdAt: '2026-04-01T12:00:00Z'
};

function person(overrides: Partial<Personnel> = {}): Personnel {
	return {
		id: 'person-1',
		rank: 'SGT',
		lastName: 'Smith',
		firstName: 'Jane',
		mos: '68W',
		clinicRole: 'Medic',
		groupId: 'group-alpha',
		groupName: 'Alpha',
		...overrides
	};
}

interface RouteRows {
	personnel?: Personnel[];
	groups?: Group[];
	ictTasks?: IctTask[];
	completions?: PersonnelIctCompletion[] | Promise<PersonnelIctCompletion[]>;
}

function workspace({
	personnel = [],
	groups = [],
	ictTasks = [],
	completions = []
}: RouteRows): CriticalTasksWorkspaceResult {
	return {
		laneKey: 'critical-tasks',
		data: {
			settings: { defaultExpirationMonths: 12, expiringSoonWarningDays: 60 },
			personnel,
			groups,
			pinnedGroups: [],
			ictTasks,
			personnelIctCompletions: completions
		},
		hydration: {
			orgId: 'org-1',
			confirmedChangesByTab: {},
			personnel: { snapshotKey: 'personnel', items: personnel },
			groups: { snapshotKey: 'groups', items: groups },
			pinnedGroups: { snapshotKey: 'pins', items: [] },
			ictTasks: { snapshotKey: 'ict-tasks', items: ictTasks },
			personnelIctCompletions: { snapshotKey: 'completions', items: completions }
		}
	} as CriticalTasksWorkspaceResult;
}

function renderRoute(rows: RouteRows) {
	const data = { orgId: 'org-1', shell: { org: { id: 'org-1' } }, criticalTasks: { data: workspace(rows) } };
	return render(CriticalTasksRoute, { props: { data: data as never } });
}

const alphaGroup: Group = { id: 'group-alpha', name: 'Alpha', sortOrder: 0, parentId: null, depth: 1 as const };
const bravoGroup: Group = { id: 'group-bravo', name: 'Bravo', sortOrder: 1, parentId: null, depth: 1 as const };

describe('critical tasks page', () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-05-01T12:00:00.000Z'));
		mockOrgContext.role = 'owner';
		mockOrgContext.isOwner = true;
		mockOrgContext.isAdmin = false;
		mockOrgContext.isPrivileged = true;
		mockOrgContext.capabilityMap.criticalTasks = 'configure';
		mockOrgContext.scopeSet = { kind: 'organization' };
	});

	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
		vi.useRealTimers();
		vi.unstubAllGlobals();
		Object.values(criticalTasksWorkspaceLane).forEach((store) => store.unload());
	});

	it('exports the matrix with the group, gaps and trimmed search chosen in the toolbar', async () => {
		const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 503 } as Response);
		vi.stubGlobal('fetch', fetchMock);

		renderRoute({
			personnel: [
				person({ id: 'smith', lastName: 'Smith', groupId: alphaGroup.id, groupName: alphaGroup.name }),
				person({ id: 'jones', lastName: 'Jones', groupId: bravoGroup.id, groupName: bravoGroup.name })
			],
			groups: [alphaGroup, bravoGroup],
			ictTasks: [ictTask]
		});
		const group = screen.getByRole('button', { name: 'Critical Tasks group filter' });
		group.focus();
		await fireEvent.keyDown(group, { key: 'ArrowDown' });
		const alpha = await screen.findByRole('option', { name: /Alpha/ });
		await fireEvent.pointerUp(alpha);
		expect(group.textContent).toContain('Alpha');
		await fireEvent.click(screen.getByRole('button', { name: 'Gaps only' }));
		await fireEvent.input(screen.getByRole('searchbox', { name: 'Search by name, rank, or MOS' }), {
			target: { value: '  smith ' }
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Export Excel' }));

		await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
		expect(fetchMock.mock.calls[0][0]).toBe(
			'/org/org-1/api/critical-tasks/matrix/export?groupFilter=group-alpha&search=smith&gapsOnly=true'
		);
	});
});
