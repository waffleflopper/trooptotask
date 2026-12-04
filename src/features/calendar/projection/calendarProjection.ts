import { z } from 'zod';
import { dateOnlySchema, uuidSchema } from '$lib/utils/inputSchemas';
import type { EventTaskingSummary, TaskingRowFacts, TaskingWorkspace } from '../taskings/taskingReadModel';

const activeStatusSchema = z.enum(['open', 'in_progress', 'blocked']);

const projectedEventSchema = z.object({
	id: uuidSchema,
	title: z.string(),
	startsOn: dateOnlySchema,
	endsOn: dateOnlySchema,
	cancelled: z.boolean(),
	hasWork: z.boolean(),
	host: z.string().nullable()
});

const projectedSuspenseSchema = z.object({
	taskingId: uuidSchema,
	title: z.string(),
	suspenseOn: dateOnlySchema,
	status: activeStatusSchema
});

const projectedCommitmentSchema = z.object({
	conflicts: z.boolean(),
	taskingId: uuidSchema,
	title: z.string(),
	personnelId: uuidSchema,
	startsOn: dateOnlySchema,
	endsOn: dateOnlySchema
});

export const calendarProjectionSchema = z.object({
	events: z.array(projectedEventSchema),
	suspenses: z.array(projectedSuspenseSchema),
	commitments: z.array(projectedCommitmentSchema)
});

export type ProjectedEvent = z.infer<typeof projectedEventSchema>;

export type ProjectedSuspense = z.infer<typeof projectedSuspenseSchema>;

export type ProjectedCommitment = z.infer<typeof projectedCommitmentSchema>;

export type CalendarProjection = z.infer<typeof calendarProjectionSchema>;

export interface CalendarTaskingFacts {
	taskings: Record<string, TaskingRowFacts>;
	events: Record<string, EventTaskingSummary>;
	needAction: number;
}

export type CalendarProjectionRead =
	| ({ kind: 'loaded'; facts: CalendarTaskingFacts } & CalendarProjection)
	| { kind: 'failed' };

export const EMPTY_PROJECTION: CalendarProjection = { events: [], suspenses: [], commitments: [] };

export const EMPTY_TASKING_FACTS: CalendarTaskingFacts = { taskings: {}, events: {}, needAction: 0 };

export function taskingNeedsAction(facts: TaskingRowFacts, today: string): boolean {
	return facts.status === 'blocked' || facts.suspenseOn < today || facts.picked < (facts.required ?? 0);
}

export function calendarTaskingFacts(
	projection: CalendarProjection,
	workspace: TaskingWorkspace,
	today: string
): CalendarTaskingFacts {
	const taskings = Object.fromEntries(
		Object.entries(workspace.taskings).filter(
			([, facts]) => facts.status === 'open' || facts.status === 'in_progress' || facts.status === 'blocked'
		)
	);
	const events = Object.fromEntries(
		projection.events.flatMap((event) => {
			const summary = workspace.events[event.id];
			return summary ? [[event.id, summary] as const] : [];
		})
	);
	const needAction = Object.values(taskings).filter((facts) => taskingNeedsAction(facts, today)).length;
	return { taskings, events, needAction };
}

export function mergeTaskingFacts(current: CalendarTaskingFacts, next: CalendarTaskingFacts): CalendarTaskingFacts {
	return { taskings: next.taskings, events: { ...current.events, ...next.events }, needAction: next.needAction };
}

export function mergeProjections(current: CalendarProjection, next: CalendarProjection): CalendarProjection {
	return {
		events: uniqueBy([...current.events, ...next.events], (event) => event.id).sort(
			(a, b) => a.startsOn.localeCompare(b.startsOn) || a.title.localeCompare(b.title) || (a.id < b.id ? -1 : 1)
		),
		suspenses: uniqueBy([...current.suspenses, ...next.suspenses], (suspense) => suspense.taskingId),
		commitments: uniqueBy(
			[...current.commitments, ...next.commitments],
			(commitment) => `${commitment.personnelId}:${commitment.taskingId}`
		)
	};
}

export function replaceProjectionRange(
	current: CalendarProjection,
	range: { rangeStart: string; rangeEnd: string },
	next: CalendarProjection
): CalendarProjection {
	const overlaps = ({ startsOn, endsOn }: { startsOn: string; endsOn: string }) =>
		endsOn >= range.rangeStart && startsOn <= range.rangeEnd;
	return mergeProjections(
		{
			events: current.events.filter((event) => !overlaps(event)),
			suspenses: current.suspenses.filter(
				({ suspenseOn }) => suspenseOn < range.rangeStart || suspenseOn > range.rangeEnd
			),
			commitments: current.commitments.filter((commitment) => !overlaps(commitment))
		},
		next
	);
}

function uniqueBy<T>(items: readonly T[], key: (item: T) => string): T[] {
	return [...new Map(items.map((item) => [key(item), item])).values()];
}
