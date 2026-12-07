import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { takesDutyOn, trackOf } from '$features/calendar/roster/rosterCalendar';
import { assigned, rosterFacts, typed } from '$features/calendar/roster/rosterFixtures.test-support';
import { closeForm, passedOver } from '$features/calendar/roster/rosterReadouts';
import { simulateRoster, withAssignment } from '$features/calendar/roster/rosterSimulation';
import type {
	PickPlan,
	RosterAvailability,
	RosterFacts,
	RosterPerson,
	RosterRun,
	WeekendMode
} from '$features/calendar/roster/rosterTypes';
import { addDays, fromDayNumber, toDayNumber, type DayNumber } from '$lib/utils/dayNumber';

const FORM_START = '2026-10-01';
const WINDOW_END = '2026-10-31';
const MODES: readonly WeekendMode[] = ['same', 'separate', 'none'];
const NO_HOLIDAYS: ReadonlySet<number> = new Set();
const FILL_WINDOW: PickPlan = { kind: 'fill', days: { from: FORM_START, through: WINDOW_END } };

function rosterPerson(index: number, rank: string, lastName: string): RosterPerson {
	return {
		id: `p-${index}`,
		rank,
		lastName,
		firstName: '',
		states: [{ from: '2026-01-01', active: true, rank, mos: '', clinicRole: '', groupId: null }]
	};
}

const peopleArb = fc
	.array(fc.tuple(fc.constantFrom('SSG', 'SGT', 'SPC'), fc.constantFrom('Kim', 'Lee', 'Moss')), {
		minLength: 1,
		maxLength: 6
	})
	.map((drafts) => drafts.map(([rank, lastName], index) => rosterPerson(index, rank, lastName)));

const dayInOctober = fc.integer({ min: 0, max: 30 }).map((offset) => addDays(FORM_START, offset));

function availabilityArb(people: readonly RosterPerson[]) {
	return fc.array(
		fc
			.tuple(
				fc.constantFrom(...people.map((p) => p.id)),
				fc.constantFrom('tdy', 'leave', 'detail', 'arrest'),
				fc.integer({ min: -3, max: 30 }),
				fc.integer({ min: 0, max: 6 })
			)
			.map(
				([personnelId, statusTypeId, start, length]): RosterAvailability => ({
					personnelId,
					statusTypeId,
					startDate: addDays(FORM_START, start),
					endDate: addDays(FORM_START, start + length)
				})
			),
		{ maxLength: 8 }
	);
}

const factsArb = peopleArb.chain((people) =>
	fc
		.record({
			availability: availabilityArb(people),
			starting: fc.array(fc.option(fc.integer({ min: 0, max: 12 }), { nil: undefined }), {
				minLength: people.length,
				maxLength: people.length
			}),
			weekendMode: fc.constantFrom(...MODES),
			holidays: fc.uniqueArray(dayInOctober, { maxLength: 3 }),
			joins: fc.array(fc.option(dayInOctober, { nil: undefined }), {
				minLength: people.length,
				maxLength: people.length
			}),
			excusals: fc.array(
				fc.record({
					personId: fc.constantFrom(...people.map((p) => p.id)),
					reason: fc.constant('Excused'),
					from: fc.integer({ min: -5, max: 30 }).map((offset) => addDays(FORM_START, offset)),
					length: fc.option(fc.integer({ min: 0, max: 10 }), { nil: null })
				}),
				{ maxLength: 2 }
			)
		})
		.map(({ availability, starting, weekendMode, holidays, joins, excusals }) =>
			rosterFacts({
				today: '2026-09-30',
				window: { from: FORM_START, through: WINDOW_END },
				people: people.map((p, index) => {
					const joined = joins[index];
					return joined === undefined
						? p
						: { ...p, states: [{ ...p.states[0], from: joined }] as RosterPerson['states'] };
				}),
				excusals: excusals.map(({ length, ...excusal }) => ({
					...excusal,
					through: length === null ? null : addDays(excusal.from, length)
				})),
				availability,
				holidays,
				form: {
					rules: { pool: null, weekendMode },
					startingNumbers: people.flatMap((p, index) => {
						const count = starting[index];
						if (count === undefined) return [];
						return weekendMode === 'separate'
							? [typed(p.id, count, 'weekday'), typed(p.id, count, 'weekend')]
							: [typed(p.id, count, weekendMode === 'same' ? 'all' : 'weekday')];
					})
				}
			})
		)
);

function picksAndCounts(run: RosterRun) {
	const observed = {
		days: run.days,
		changes: run.changes,
		unfilled: run.unfilled,
		end: run.end,
		poolChanges: run.poolChanges
	};
	return JSON.parse(
		JSON.stringify(observed, (key, value) => (key === 'reason' || key === 'returningFrom' ? undefined : value))
	);
}

function permuted<T>(items: readonly T[], keys: readonly number[]): T[] {
	return items
		.map((item, index) => ({ item, key: keys[index % Math.max(1, keys.length)] ?? 0, index }))
		.sort((a, b) => a.key - b.key || b.index - a.index)
		.map(({ item }) => item);
}

describe('calendar roster invariants', () => {
	// trackOf (src/features/calendar/roster/rosterCalendar.ts:15) decides whether a day is a weekday, a weekend or
	// holiday, or no duty day. simulateRoster (rosterSimulation.ts:174) and the calendar's open-day buttons
	// (calendarLanes.ts:136) rely on it agreeing with the real weekday.
	it('PROVEN by exhaustion: trackOf matches the UTC weekday for every day 1970-01-01..2100-12-31, every mode, holiday or not', () => {
		const first = toDayNumber('1970-01-01');
		const last = toDayNumber('2100-12-31');
		for (let day = first; day <= last; day++) {
			const jsDay = new Date(day * 86_400_000).getUTCDay();
			for (const holiday of [false, true]) {
				const holidays = holiday ? new Set([day]) : NO_HOLIDAYS;
				const off = jsDay === 0 || jsDay === 6 || holiday;
				for (const mode of MODES) {
					const expected = mode === 'same' ? 'all' : !off ? 'weekday' : mode === 'separate' ? 'weekend' : null;
					if (trackOf(mode, day as DayNumber, holidays) !== expected) {
						expect.fail(
							`${fromDayNumber(day)} ${mode} holiday=${holiday}: ${trackOf(mode, day as DayNumber, holidays)}`
						);
					}
				}
			}
		}
	});

	// simulateRoster sorts people into DA-6 order (rosterSimulation.ts:45) so the result never depends on the order
	// the database returned rows in. Same facts in another order must pick the same people with the same counts.
	// The away reason is left out here: it is order-dependent, pinned under counterexamples.
	it('simulateRoster picks the same people with the same counts for the same facts in any input order', () => {
		fc.assert(
			fc.property(factsArb, fc.array(fc.integer(), { minLength: 1, maxLength: 12 }), (facts, keys) => {
				const shuffled: RosterFacts = {
					...facts,
					people: permuted(facts.people, keys),
					excusals: permuted(facts.excusals, keys),
					availability: permuted(facts.availability, keys),
					statusTypes: permuted(facts.statusTypes, keys),
					holidays: permuted(facts.holidays, keys),
					form: { ...facts.form, startingNumbers: permuted(facts.form.startingNumbers, keys) }
				};
				expect(picksAndCounts(simulateRoster(shuffled, FILL_WINDOW))).toEqual(
					picksAndCounts(simulateRoster(facts, FILL_WINDOW))
				);
			}),
			{ numRuns: 60 }
		);
	});

	// The DA-6 rule (rosterSimulation.ts:189-194) picks the available member with the highest count. Nobody who is
	// available may be passed over, and an unfilled day means nobody was available.
	it('the rule never passes over an available member and never picks an unavailable one', () => {
		fc.assert(
			fc.property(factsArb, (facts) => {
				const run = simulateRoster(facts, FILL_WINDOW);
				for (const day of run.days) {
					const skipped = passedOver(day);
					expect(skipped.every((entry) => entry.effect.code !== 'available')).toBe(true);
					if (day.rulePick === null) {
						expect(day.standing.every((entry) => entry.effect.code !== 'available')).toBe(true);
					} else {
						const pick = day.standing.find((entry) => entry.personId === day.rulePick)!;
						expect(pick.effect.code).toBe('available');
					}
				}
			}),
			{ numRuns: 60 }
		);
	});

	// Fairness: with a fixed pool where everyone is always available and starts level, the roster is a strict
	// rotation. Every run of n consecutive picks names each of the n members once.
	it('a level, always-available pool rotates: every n consecutive picks name n different people', () => {
		fc.assert(
			fc.property(
				peopleArb,
				fc.constantFrom(...MODES),
				fc.integer({ min: 0, max: 9 }),
				(people, weekendMode, level) => {
					const facts = rosterFacts({
						window: { from: FORM_START, through: WINDOW_END },
						people,
						form: {
							rules: { pool: null, weekendMode },
							startingNumbers: people.flatMap((p) =>
								weekendMode === 'separate'
									? [typed(p.id, level, 'weekday'), typed(p.id, level, 'weekend')]
									: [typed(p.id, level, weekendMode === 'same' ? 'all' : 'weekday')]
							)
						}
					});
					const run = simulateRoster(facts, FILL_WINDOW);
					expect(run.unfilled).toEqual([]);
					for (const track of ['all', 'weekday', 'weekend']) {
						const picks = run.changes.filter((change) => change.track === track).map((change) => change.personId);
						for (let at = 0; at + people.length <= picks.length; at++) {
							expect(new Set(picks.slice(at, at + people.length)).size).toBe(people.length);
						}
					}
				}
			)
		);
	});

	// closeForm (rosterReadouts.ts:265) carries every count into the next form. Closing on any day and reopening
	// with the carried numbers must pick exactly who one uninterrupted form would have picked.
	it('closing a form and reopening with the carried counts continues the same rotation', () => {
		fc.assert(
			fc.property(factsArb, fc.integer({ min: 0, max: 29 }), (facts, cut) => {
				const whole = simulateRoster(facts, FILL_WINDOW);
				const closeOn = addDays(FORM_START, cut);
				const reopenOn = addDays(closeOn, 1);
				const served = whole.changes.filter((change) => change.date <= closeOn);
				const { carry } = closeForm(
					{ ...facts, assignments: served.map((change) => assigned(change.date, change.personId, 'roster')) },
					closeOn
				);
				const next = simulateRoster(
					{
						...facts,
						window: { from: reopenOn, through: WINDOW_END },
						form: { ...facts.form, id: 'form-2', startsOn: reopenOn, startingNumbers: carry }
					},
					{ kind: 'fill', days: { from: reopenOn, through: WINDOW_END } }
				);
				const picks = (run: RosterRun) => run.changes.map((change) => `${change.date} ${change.personId}`);
				expect(picks(next)).toEqual(picks(whole).filter((pick) => pick.slice(0, 10) > closeOn));
			}),
			{ numRuns: 60 }
		);
	});

	// withAssignment (rosterSimulation.ts:288) is how previews apply a pick. Applying the same pick twice must
	// equal applying it once, and the date must end with exactly one slot for the roster's type.
	it('withAssignment is idempotent and leaves exactly one slot of the roster type on the date', () => {
		const assignmentArb = fc
			.tuple(dayInOctober, fc.constantFrom('p-0', 'p-1', 'p-2'), fc.constantFrom('staff-duty', 'cq'))
			.map(([date, assigneeId, type]) => assigned(date, assigneeId, 'roster', type));
		fc.assert(
			fc.property(fc.array(assignmentArb, { maxLength: 8 }), assignmentArb, (assignments, pick) => {
				const facts = rosterFacts({
					assignments,
					swaps:
						assignments.length >= 2
							? [
									{
										id: 's',
										days: [
											{ date: assignments[0].date, heldBy: 'p-0' },
											{ date: assignments[1].date, heldBy: 'p-1' }
										]
									}
								]
							: []
				});
				const change = { date: pick.date, assigneeId: pick.assigneeId, source: 'manual' as const };
				const once = withAssignment(facts, change);
				expect(withAssignment(once, change)).toEqual(once);
				const slots = once.assignments.filter((a) => a.date === pick.date && a.assignmentTypeId === facts.type.id);
				expect(slots).toEqual([{ ...change, assignmentTypeId: facts.type.id }]);
			})
		);
	});

	describe('counterexamples', () => {
		// mark() keeps the first effect of the highest precedence (rosterSimulation.ts:68 uses a strict <), and roster
		// availability arrives ordered by row id (calendarAvailabilityPersistence.server.ts:73). A soldier on Leave and
		// TDY the same day shows whichever row has the smaller random id as the DA-6 away reason.
		it('two away statuses on one day give a DA-6 reason that depends on row order', () => {
			const soldier = rosterPerson(0, 'SPC', 'Kim');
			const leave: RosterAvailability = {
				personnelId: 'p-0',
				statusTypeId: 'leave',
				startDate: FORM_START,
				endDate: FORM_START
			};
			const tdy: RosterAvailability = { ...leave, statusTypeId: 'tdy' };
			const reasonOn = (availability: RosterAvailability[]) => {
				const run = simulateRoster(rosterFacts({ people: [soldier], availability }), FILL_WINDOW);
				return run.byDate.get(FORM_START)!.standing[0].effect;
			};
			expect(reasonOn([tdy, leave])).toEqual({ code: 'A', reason: 'TDY' });
			expect(reasonOn([leave, tdy])).toEqual({ code: 'A', reason: 'Leave' });
		});

		// weekdayOfDayNumber is negative before 1969-12-27 (see dayNumber.invariants), so trackOf never sees a Saturday
		// there. Reachable by paging the calendar back to December 1969: a 'none' duty type offers an open Saturday.
		it('trackOf calls Saturday 1969-12-20 a weekday, so a no-weekend duty takes duty on it', () => {
			const saturday = toDayNumber('1969-12-20');
			expect(new Date('1969-12-20T00:00:00Z').getUTCDay()).toBe(6);
			expect(trackOf('none', saturday, NO_HOLIDAYS)).toBe('weekday');
			expect(takesDutyOn({ assignTo: 'personnel', weekendMode: 'none' }, saturday, NO_HOLIDAYS)).toBe(true);
			expect(trackOf('none', toDayNumber('1969-12-21'), NO_HOLIDAYS)).toBeNull();
		});
	});
});
