import { describe, expect, it } from 'vitest';
import type { TaskingAttentionRow } from '$features/calendar';
import { POLICY_ACTION_CATALOG } from '$lib/access/policyEvaluator';
import type { DashboardTaskingsState } from '../contracts';
import type { DashboardAccess } from './dashboardAccess';
import type { DashboardInputs } from './dashboardInputs';
import { composeDashboardSections } from './dashboardSections';
import { DASHBOARD_SECTIONS } from './dashboardSectionRegistry';
import { taskingAttention } from './taskingAttention';

const ALPHA = 'group-alpha';
const base: TaskingAttentionRow = {
	taskingId: 't-1',
	kind: 'short',
	title: 'Provide four medics',
	responsibility: { kind: 'group', groupId: ALPHA },
	eventTitle: 'Range week',
	suspenseOn: '2026-10-30',
	executionStartsOn: '2026-10-28',
	required: 4,
	picked: 2,
	equipmentNotReady: 1
};

function inputs(taskings: DashboardTaskingsState): DashboardInputs {
	return {
		today: '2026-10-26',
		forecastDays: [],
		groups: [{ id: ALPHA, name: 'Alpha' }],
		page: { orgId: 'org-1', orgName: 'Test Unit', taskings }
	} as unknown as DashboardInputs;
}

const ready = (...rows: TaskingAttentionRow[]) =>
	inputs({
		status: 'ready',
		attention: { rows, total: rows.length, onTrack: [] },
		forecast: { events: [], suspenses: [] }
	});
describe('taskingAttention', () => {
	it('counts days late for an Overdue Tasking and offers to mark it done in place', () => {
		const [item] = taskingAttention(
			ready({ ...base, kind: 'overdue', suspenseOn: '2026-10-23', required: null, equipmentNotReady: 0 })
		);

		expect(item).toMatchObject({
			kind: 'taskingOverdue',
			subtitle: expect.stringMatching(/23 Oct.*Alpha.*Range week/),
			timing: '3 days late',
			urgency: { daysLate: 3 },
			action: { label: 'Mark done', mode: 'run', policy: POLICY_ACTION_CATALOG.calendar.manageTaskings }
		});
	});
});

describe('the Events & Taskings section', () => {
	const access = (viewEvents: boolean): DashboardAccess => ({
		can: (action) => action !== POLICY_ACTION_CATALOG.calendar.viewEvents || viewEvents,
		isPrivileged: false
	});
	const only = DASHBOARD_SECTIONS.filter((section) => section.id === 'eventsAndTaskings');

	it('adds nothing for a viewer who cannot see Events', () => {
		const parts = composeDashboardSections(only, inputs({ status: 'pending' }), [], access(false));

		expect(parts.needsYou.ranked).toEqual([]);
		expect(parts.needsYouLoads).toEqual([]);
	});
});
