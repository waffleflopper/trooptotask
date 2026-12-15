import { transitionTaskingRequest, type TaskingAttentionRow, type TaskingTransition } from '$features/calendar';
import { acknowledgeAwardTracking } from '$features/personnel';
import { loadRecordClassDialog } from '$features/training';
import type { Personnel } from '$features/personnel/contracts';
import { POLICY_ACTION_CATALOG } from '$lib/access/policyEvaluator';
import { scopeSetResourceForGroupId } from '$lib/access/scopeSetAccess';
import { personnelResource } from './dashboardAccess';
import type { DashboardInputs } from './dashboardInputs';
import { DUTY_FILL_DAYS } from './dutyFill';
import type { NeedsYouAction } from './needsYou';

const { calendar, onboarding, personnel, ratingScheme, training } = POLICY_ACTION_CATALOG;

export function updateStatusAction(inputs: DashboardInputs, entryId: string): NeedsYouAction {
	const orgId = inputs.page.orgId;
	return {
		label: 'Update status',
		policy: ratingScheme.updateEntries,
		mode: 'dialog',
		open: async () => {
			const { openUpdateStatusPanel } = await import('../components/needs-you/updateStatusPanel');
			return openUpdateStatusPanel(orgId, entryId);
		}
	};
}

export function recordClassAction(
	inputs: DashboardInputs,
	trainingTypeId: string,
	people: readonly Personnel[]
): NeedsYouAction | null {
	const trainingType = inputs.page.dashboard.data.trainingTypes.find((type) => type.id === trainingTypeId);
	if (!trainingType) return null;
	const orgId = inputs.page.orgId;
	return {
		label: 'Record class',
		policy: training.recordCompletions,
		mode: 'dialog',
		open: async () => {
			const [{ default: Panel }, { default: Dialog }] = await Promise.all([
				import('../components/needs-you/RecordClassPanel.svelte'),
				loadRecordClassDialog()
			]);
			return {
				kind: 'recordClass',
				component: Panel,
				props: { orgId, trainingType, people, today: inputs.today, Dialog }
			};
		}
	};
}

export function fillDutyAction(assignmentTypeId: string, openDays: number): NeedsYouAction {
	const days = Math.min(openDays, DUTY_FILL_DAYS);
	return {
		label: `Fill ${days} ${days === 1 ? 'day' : 'days'}`,
		policy: calendar.manageAssignments,
		mode: 'expand',
		open: async () => {
			const { default: Panel } = await import('../components/needs-you/DutyFillPanel.svelte');
			return { kind: 'dutyFill', component: Panel, props: { assignmentTypeId } };
		}
	};
}

export function checkOffAction(href: string): NeedsYouAction {
	return { label: 'Check off', policy: onboarding.manageWorkflows, mode: 'link', href };
}

export function awardStartedAction(inputs: DashboardInputs, person: Personnel): NeedsYouAction {
	const orgId = inputs.page.orgId;
	return {
		label: 'Award started',
		policy: personnel.manageRecords,
		resource: personnelResource(person),
		mode: 'run',
		run: async (updates) => {
			await acknowledgeAwardTracking(orgId, person.id);
			updates.putRecord(orgId, { list: 'awardTrackingAcknowledgedPersonnelIds', personnelId: person.id });
		}
	};
}

function taskingResource(row: TaskingAttentionRow) {
	return scopeSetResourceForGroupId(row.responsibility.kind === 'group' ? row.responsibility.groupId : null);
}

export function taskingStatusAction(
	inputs: DashboardInputs,
	row: TaskingAttentionRow,
	label: string,
	transition: TaskingTransition
): NeedsYouAction {
	const orgId = inputs.page.orgId;
	return {
		label,
		policy: calendar.manageTaskings,
		resource: taskingResource(row),
		mode: 'run',
		run: async (updates) => {
			await transitionTaskingRequest(orgId, row.taskingId, transition);
			await updates.refreshTaskings();
		}
	};
}

export function pickPeopleAction(
	inputs: DashboardInputs,
	row: TaskingAttentionRow,
	label: string,
	href: string
): NeedsYouAction {
	const groups = Object.fromEntries(inputs.groups.map((group) => [group.id, group.name]));
	const props = {
		orgId: inputs.page.orgId,
		taskingId: row.taskingId,
		title: row.title,
		href,
		required: row.required,
		swap: row.kind === 'conflict' ? row.conflict : null,
		groups
	};
	return {
		label,
		policy: calendar.manageTaskings,
		resource: taskingResource(row),
		mode: 'expand',
		open: async () => {
			const { default: Panel } = await import('../components/needs-you/PickPeoplePanel.svelte');
			return { kind: 'pickPeople', component: Panel, props };
		}
	};
}
