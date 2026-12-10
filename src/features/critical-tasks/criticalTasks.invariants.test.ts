import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { addDays, daysBetween, fromDayNumber, toDayNumber } from '$lib/utils/dayNumber';
import type { IctStatus, PersonnelIctCompletion } from '$features/critical-tasks/criticalTasks.types';
import {
	calculateIctExpirationDate,
	getIctStatus,
	normalizeCriticalTasksSettings
} from '$features/critical-tasks/utils/ictStatus';
import { buildPersonnelCriticalTaskReadiness } from '$features/critical-tasks/utils/personnelCriticalTaskItems';
import { tallyReadiness, type ReadinessFact } from '$features/critical-tasks/utils/readinessRollup';
import {
	CRITICAL_TASK_READINESS_THRESHOLD_PERCENT,
	ICT_READINESS_ROLLUP,
	criticalTaskReadinessPercent,
	criticalTaskReadinessTier
} from '$features/critical-tasks/utils/ictReadinessSnapshot';

const monthIndex = (key: string) => Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7)) - 1;
const STATES: IctStatus[] = ['current', 'expiring-soon', 'expired', 'not-recorded'];

function facts(counts: Partial<Record<IctStatus, number>>): ReadinessFact<IctStatus>[] {
	return Object.entries(counts).flatMap(([state, count]) =>
		Array.from({ length: count }, (_, index) => ({
			subjectKey: `person-${index}`,
			requirementKey: 'task',
			state: state as IctStatus
		}))
	);
}

describe('critical task invariants', () => {
	it('PROVEN by exhaustion: for every completion date 2023-2028 and every 1-60 month cycle, the due date lands N calendar months later, clamped to month end', () => {
		for (let day = toDayNumber('2023-01-01'); day <= toDayNumber('2028-12-31'); day++) {
			const completion = fromDayNumber(day);
			for (let months = 1; months <= 60; months++) {
				const due = calculateIctExpirationDate(completion, { expirationMonths: months })!;
				const sameDay = due.slice(8) === completion.slice(8);
				const clampedToMonthEnd = due.slice(8) < completion.slice(8) && addDays(due, 1).slice(8) === '01';
				if (
					due <= completion ||
					monthIndex(due) - monthIndex(completion) !== months ||
					!(sameDay || clampedToMonthEnd)
				) {
					expect.fail(`${completion} + ${months} months -> ${due}`);
				}
			}
		}
	});

	it('PROVEN by exhaustion: status is expired after the due date, expiring within the warning window up to and including it, current before', () => {
		for (let day = toDayNumber('2024-01-01'); day <= toDayNumber('2024-12-31'); day++) {
			const completion = fromDayNumber(day);
			for (const expirationMonths of [1, 12, 36]) {
				for (const expiringSoonWarningDays of [1, 30, 60]) {
					const due = calculateIctExpirationDate(completion, { expirationMonths })!;
					for (let offset = -(expiringSoonWarningDays + 2); offset <= 2; offset++) {
						const asOf = addDays(due, offset);
						const info = getIctStatus(completion, { expirationMonths }, { expiringSoonWarningDays }, asOf);
						const left = daysBetween(asOf, due);
						const expected: IctStatus =
							left < 0 ? 'expired' : left <= expiringSoonWarningDays ? 'expiring-soon' : 'current';
						if (info.status !== expected || info.daysUntilExpiration !== left || info.expirationDate !== due) {
							expect.fail(
								`${completion} +${expirationMonths}mo warn ${expiringSoonWarningDays} as of ${asOf}: ${JSON.stringify(info)}`
							);
						}
					}
				}
			}
		}
	});

	it('settings normalize to positive whole numbers whatever is saved', () => {
		const saved = fc.oneof(fc.integer(), fc.double(), fc.constant(null), fc.constant(undefined));
		fc.assert(
			fc.property(saved, saved, (defaultExpirationMonths, expiringSoonWarningDays) => {
				const settings = normalizeCriticalTasksSettings({ defaultExpirationMonths, expiringSoonWarningDays });
				for (const value of [settings.defaultExpirationMonths, settings.expiringSoonWarningDays]) {
					expect(Number.isInteger(value) && value > 0).toBe(true);
				}
			})
		);
	});

	it('a person sees only live tasks for their MOS, each with its newest completion and full history', () => {
		const dateKey = fc.integer({ min: toDayNumber('2024-01-01'), max: toDayNumber('2026-12-31') }).map(fromDayNumber);
		const task = fc.record({
			mos: fc.subarray(['11B', '68W', '25U']),
			archived: fc.boolean(),
			expirationMonths: fc.option(fc.integer({ min: 1, max: 36 }), { nil: null })
		});
		const completion = fc.record({
			task: fc.integer({ min: 0, max: 3 }),
			completedAt: dateKey,
			createdAt: dateKey.map((key) => `${key}T12:00:00Z`)
		});
		fc.assert(
			fc.property(
				fc.array(task, { minLength: 4, maxLength: 4 }),
				fc.array(completion, { maxLength: 12 }),
				fc.constantFrom('11B', '68W', '25U'),
				(taskSpecs, completionSpecs, mos) => {
					const tasks = taskSpecs.map((spec, index) => ({
						id: `task-${index}`,
						taskCode: `T${index}`,
						title: `Task ${index}`,
						mos: spec.mos,
						expirationMonths: spec.expirationMonths,
						archivedAt: spec.archived ? '2026-01-01T00:00:00Z' : null
					}));
					const completions = completionSpecs.map(
						(spec, index): PersonnelIctCompletion => ({
							id: `completion-${index}`,
							personnelId: 'person',
							ictTaskId: `task-${spec.task}`,
							completedAt: spec.completedAt,
							validationMethod: 'Demonstration',
							validatedBy: null,
							notes: null,
							loggedBy: null,
							createdAt: spec.createdAt
						})
					);
					const readiness = buildPersonnelCriticalTaskReadiness({
						person: { id: 'person', mos },
						tasks,
						completions,
						settings: normalizeCriticalTasksSettings(null),
						asOf: '2026-06-15'
					});

					const visible = tasks.filter((item) => !item.archivedAt && (item.mos.length === 0 || item.mos.includes(mos)));
					expect(readiness.items.map((item) => item.taskId).toSorted()).toEqual(
						visible.map((item) => item.id).toSorted()
					);
					for (const item of readiness.items) {
						const own = completions.filter((entry) => entry.ictTaskId === item.taskId);
						const newestFirst = own.toSorted(
							(a, b) => b.completedAt.localeCompare(a.completedAt) || b.createdAt.localeCompare(a.createdAt)
						);
						expect(item.history.map((entry) => [entry.completedAt, entry.createdAt])).toEqual(
							newestFirst.map((entry) => [entry.completedAt, entry.createdAt])
						);
						expect(item.latest?.completedAt ?? null).toBe(newestFirst[0]?.completedAt ?? null);
						expect(item.status === 'missing').toBe(own.length === 0);
					}
				}
			)
		);
	});

	it('PROVEN by exhaustion: the percent shown agrees with its tier for every ready count of 1 to 300 applicable, and is 100 only when all are ready', () => {
		const goal = CRITICAL_TASK_READINESS_THRESHOLD_PERCENT + 10;
		for (let applicable = 1; applicable <= 300; applicable++) {
			for (let ready = 0; ready <= applicable; ready++) {
				const percent = criticalTaskReadinessPercent(ready, applicable);
				const tier = criticalTaskReadinessTier(ready, applicable);
				if (
					(percent === 100) !== (ready === applicable) ||
					percent >= CRITICAL_TASK_READINESS_THRESHOLD_PERCENT !== (tier !== 'below') ||
					percent >= goal !== (tier === 'goal')
				) {
					expect.fail(`${ready}/${applicable}: ${percent}% is tier ${tier}`);
				}
			}
		}
		expect(criticalTaskReadinessPercent(0, 0)).toBe(0);
	});

	it('a readiness tally shows the same percent as the tier it is classed in', () => {
		for (let applicable = 1; applicable <= 40; applicable++) {
			for (let ready = 0; ready <= applicable; ready++) {
				const tally = tallyReadiness(facts({ current: ready, expired: applicable - ready }), ICT_READINESS_ROLLUP);
				expect(tally.percent).toBe(criticalTaskReadinessPercent(ready, applicable));
			}
		}
		const sixteenOfTwentyThree = tallyReadiness(facts({ current: 16, expired: 7 }), ICT_READINESS_ROLLUP);
		expect(sixteenOfTwentyThree.percent).toBe(CRITICAL_TASK_READINESS_THRESHOLD_PERCENT - 1);
		expect(criticalTaskReadinessTier(16, 23)).toBe('below');
		const almostAll = tallyReadiness(facts({ current: 199, 'not-recorded': 1 }), ICT_READINESS_ROLLUP);
		expect(almostAll).toMatchObject({ ready: 199, applicable: 200, percent: 99 });
	});

	it('PROVEN by exhaustion: a readiness tally counts every fact once and only current or expiring-soon as ready, for every mix of up to six facts per state', () => {
		for (let code = 0; code < 7 ** STATES.length; code++) {
			const counts = Object.fromEntries(
				STATES.map((state, index) => [state, Math.floor(code / 7 ** index) % 7])
			) as Record<IctStatus, number>;
			const tally = tallyReadiness(facts(counts), ICT_READINESS_ROLLUP);
			const total = STATES.reduce((sum, state) => sum + counts[state], 0);
			const ready = counts.current + counts['expiring-soon'];
			if (
				tally.applicable !== total ||
				tally.ready !== ready ||
				STATES.some((state) => (tally.stateCounts.get(state) ?? 0) !== counts[state]) ||
				tally.percent < 0 ||
				tally.percent > 100
			) {
				expect.fail(
					`${JSON.stringify(counts)} -> ${JSON.stringify({ ...tally, stateCounts: [...tally.stateCounts] })}`
				);
			}
		}
	});
});
