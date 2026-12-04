import { dateOnlySchema, isUuid } from '$lib/utils/inputSchemas';
import type { TaskingExecution } from '../taskingModel';
import type { TaskingPick } from './staffingModel';

export const PREFILL_PEOPLE_LIMIT = 200;

export interface AvailabilityPrefill {
	taskingId: string;
	personnelIds: string[];
	startDate: string;
	endDate: string;
}

export const taskingHref = (orgUrlSegment: string, taskingId: string) =>
	`/org/${orgUrlSegment}/calendar/taskings/${taskingId}`;

export function availabilityTargets(picks: TaskingPick[], canSet: (groupId: string | null) => boolean): TaskingPick[] {
	return picks.filter((pick) => pick.reviewSince === null && !pick.archived && canSet(pick.groupId));
}

export function setAvailabilityHref(
	orgUrlSegment: string,
	taskingId: string,
	execution: Pick<TaskingExecution, 'startsOn' | 'endsOn'>,
	personnelIds: string[]
): string {
	const params = new URLSearchParams({
		tab: 'add',
		tasking: taskingId,
		people: personnelIds.slice(0, PREFILL_PEOPLE_LIMIT).join(','),
		from: execution.startsOn,
		to: execution.endsOn
	});
	return `/org/${orgUrlSegment}/calendar/bulk?${params}`;
}

export function readAvailabilityPrefill(params: Pick<URLSearchParams, 'get'>): AvailabilityPrefill | null {
	const taskingId = params.get('tasking');
	const startDate = dateOnlySchema.safeParse(params.get('from'));
	const endDate = dateOnlySchema.safeParse(params.get('to'));
	if (!isUuid(taskingId) || !startDate.success || !endDate.success || endDate.data < startDate.data) return null;
	const personnelIds = [...new Set((params.get('people') ?? '').split(',').filter(isUuid))].slice(
		0,
		PREFILL_PEOPLE_LIMIT
	);
	return { taskingId, personnelIds, startDate: startDate.data, endDate: endDate.data };
}
