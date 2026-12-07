import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import {
	LENS_IDS,
	SPAN_DAYS,
	parseReportQuery,
	reportRange,
	serializeReportQuery,
	type LensId,
	type LensSpan,
	type ReportQuery
} from '$features/calendar/components/reports/reportQuery';
import type {
	AssignmentType,
	AvailabilityEntry,
	DailyAssignment,
	SpecialDay,
	StatusType
} from '$features/calendar/contracts';
import { computeAssignmentLoad } from '$features/calendar/utils/assignmentLoad';
import { allDatesInRange, computeAvailabilityForecast } from '$features/calendar/utils/calendarReports';
import { closureDates, closureListView, MAX_CLOSURE_DAYS } from '$features/calendar/utils/closureDays';
import { computeTimeAway } from '$features/calendar/utils/timeAway';
import { BUILT_IN_RANK_CATALOG, type Personnel } from '$features/personnel/contracts';
import { addDays, fromDayNumber, toDayNumber } from '$lib/utils/dayNumber';

const BASE = '2026-03-01';
const ORIGINAL_TZ = process.env.TZ;

function useTimeZone(zone: string) {
	process.env.TZ = zone;
}

afterEach(() => {
	if (ORIGINAL_TZ === undefined) delete process.env.TZ;
	else process.env.TZ = ORIGINAL_TZ;
});

const dateKey = (min: string, max: string) =>
	fc.integer({ min: toDayNumber(min), max: toDayNumber(max) }).map((day) => fromDayNumber(day));
const daysBetweenInclusive = (from: string, to: string) => {
	const days: string[] = [];
	for (let day = toDayNumber(from); day <= toDayNumber(to); day++) days.push(fromDayNumber(day));
	return days;
};

function soldier(index: number): Personnel {
	return {
		id: `p-${index}`,
		rank: 'SGT',
		lastName: `Last${index}`,
		firstName: 'First',
		mos: '68W',
		clinicRole: '',
		groupId: null,
		groupName: ''
	};
}

function statusType(id: string, sortOrder: number): StatusType {
	return {
		id,
		name: id,
		color: '#000000',
		textColor: '#ffffff',
		shortLabel: null,
		rosterEffect: 'A',
		sortOrder,
		archivedAt: null
	};
}

const STATUS_TYPES = [statusType('leave', 0), statusType('tdy', 1), statusType('appointment', 2)];
const AWAY = new Set(['leave', 'tdy']);

const entriesArb = (people: number) =>
	fc
		.array(
			fc.tuple(
				fc.integer({ min: 0, max: people - 1 }),
				fc.constantFrom('leave', 'tdy', 'appointment'),
				fc.integer({ min: -10, max: 40 }),
				fc.integer({ min: 0, max: 12 })
			),
			{ maxLength: 10 }
		)
		.map((drafts) =>
			drafts.map(
				([person, statusTypeId, start, length], index): AvailabilityEntry => ({
					id: `e-${index}`,
					personnelId: `p-${person}`,
					statusTypeId,
					startDate: addDays(BASE, start),
					endDate: addDays(BASE, start + length)
				})
			)
		);

const reportArb = fc.integer({ min: 1, max: 4 }).chain((people) =>
	fc.record({
		people: fc.constant(Array.from({ length: people }, (_, index) => soldier(index))),
		entries: entriesArb(people),
		start: fc.integer({ min: -5, max: 20 }).map((offset) => addDays(BASE, offset)),
		days: fc.integer({ min: 1, max: 30 })
	})
);

const coveredBy = (entries: readonly AvailabilityEntry[], personnelId: string, date: string) =>
	entries.filter((entry) => entry.personnelId === personnelId && entry.startDate <= date && date <= entry.endDate);

describe('calendar report invariants', () => {
	it('a serialized report query reads back to the same lens, span length and date range', () => {
		const spanArb = fc.record({
			direction: fc.constantFrom<LensSpan['direction']>('ahead', 'back'),
			defaultDays: fc.constantFrom(...SPAN_DAYS)
		});
		fc.assert(
			fc.property(
				fc.tuple(spanArb, spanArb, spanArb),
				fc.constantFrom(...LENS_IDS),
				fc.constantFrom(...SPAN_DAYS),
				fc.option(dateKey('2025-01-01', '2027-12-31'), { nil: null }),
				fc.option(dateKey('2025-01-01', '2027-12-31'), { nil: null }),
				(spans, lens, days, start, today) => {
					const spanOf = (id: LensId) => spans[LENS_IDS.indexOf(id)];
					const query: ReportQuery = { lens, days, start };
					const read = parseReportQuery(new URLSearchParams(serializeReportQuery(query, today, spanOf(lens))), spanOf);
					expect(read.lens).toBe(lens);
					expect(read.days).toBe(days);
					expect(reportRange(read, today, spanOf(lens))).toEqual(reportRange(query, today, spanOf(lens)));
				}
			)
		);
	});

	it('time away counts each away day once per person and its status split sums to the total', () => {
		fc.assert(
			fc.property(reportArb, ({ people, entries, start, days }) => {
				const endDate = addDays(start, days - 1);
				const report = computeTimeAway({
					personnel: people,
					entries,
					statusTypes: STATUS_TYPES,
					awayStatusTypeIds: AWAY,
					groups: [],
					showSubGroups: false,
					startDate: start,
					endDate
				});
				const away = entries.filter((entry) => AWAY.has(entry.statusTypeId));
				for (const row of report.people) {
					const expected = daysBetweenInclusive(start, endDate).filter(
						(date) => coveredBy(away, row.person.id, date).length > 0
					).length;
					expect(row.totalDays).toBe(expected);
					expect(row.byStatus.reduce((sum, status) => sum + status.days, 0)).toBe(row.totalDays);
				}
				expect(report.spanDays).toBe(days);
				expect(report.personDays).toBe(days * people.length);
				expect(report.awayDays).toBe(report.people.reduce((sum, row) => sum + row.totalDays, 0));
			})
		);
	});

	describe('time away split', () => {
		const leave: AvailabilityEntry = {
			id: 'e-1',
			personnelId: 'p-0',
			statusTypeId: 'leave',
			startDate: '2026-03-02',
			endDate: '2026-03-06'
		};
		const tdy: AvailabilityEntry = {
			...leave,
			id: 'e-2',
			statusTypeId: 'tdy',
			startDate: '2026-03-04',
			endDate: '2026-03-05'
		};
		const report = (entries: readonly AvailabilityEntry[], endDate = '2026-03-31') =>
			computeTimeAway({
				personnel: [soldier(0)],
				entries,
				statusTypes: STATUS_TYPES,
				awayStatusTypeIds: AWAY,
				groups: [],
				showSubGroups: false,
				startDate: '2026-03-01',
				endDate
			}).people[0];

		it('an overlapped day belongs to the entry that began first, in either row order', () => {
			for (const entries of [
				[leave, tdy],
				[tdy, leave]
			]) {
				expect(report(entries).byStatus).toEqual([{ statusTypeId: 'leave', days: 5 }]);
			}
		});

		it('entries that began together go to the status listed first in Status types, then to the lower id', () => {
			const sameStart = { ...tdy, startDate: leave.startDate, endDate: leave.endDate };
			for (const entries of [
				[leave, sameStart],
				[sameStart, leave]
			]) {
				expect(report(entries).byStatus).toEqual([{ statusTypeId: 'leave', days: 5 }]);
			}
			const twin = { ...leave, id: 'e-0', statusTypeId: 'leave' };
			expect(report([leave, twin]).byStatus).toEqual(report([twin, leave]).byStatus);
		});

		it('the per-status split, next-out entry and departure do not depend on the order entries arrive in', () => {
			fc.assert(
				fc.property(
					reportArb,
					fc.array(fc.integer(), { minLength: 1, maxLength: 12 }),
					({ people, entries, start, days }, keys) => {
						const shuffled = entries
							.map((entry, index) => ({ entry, key: keys[index % keys.length], index }))
							.sort((a, b) => a.key - b.key || b.index - a.index)
							.map(({ entry }) => entry);
						const run = (rows: readonly AvailabilityEntry[]) =>
							computeTimeAway({
								personnel: people,
								entries: rows,
								statusTypes: STATUS_TYPES,
								awayStatusTypeIds: AWAY,
								groups: [],
								showSubGroups: false,
								startDate: start,
								endDate: addDays(start, days - 1)
							});
						expect(run(shuffled)).toEqual(run(entries));
					}
				)
			);
		});
	});

	it('allDatesInRange and the availability forecast list every calendar day in any browser time zone', () => {
		const zones = [
			'UTC',
			'America/New_York',
			'America/Santiago',
			'America/Havana',
			'Asia/Beirut',
			'Africa/Cairo',
			'Pacific/Apia',
			'Pacific/Kiritimati'
		];
		const months = Array.from({ length: 12 }, (_, month) => [
			`2026-${String(month + 1).padStart(2, '0')}-01`,
			addDays(`2026-${String(month + 1).padStart(2, '0')}-01`, 27 + (month % 4))
		]);
		for (const zone of zones) {
			useTimeZone(zone);
			for (let day = toDayNumber('2025-01-01'); day <= toDayNumber('2027-12-31'); day++) {
				const first = fromDayNumber(day);
				for (const extra of [0, 1, 2, 31]) {
					const last = addDays(first, extra);
					const expected = daysBetweenInclusive(first, last);
					if (allDatesInRange(first, last).join() !== expected.join()) {
						expect.fail(`${zone}: ${first}..${last} gave ${allDatesInRange(first, last).join()}`);
					}
				}
			}
			for (const [first, last] of months) {
				const days = computeAvailabilityForecast([soldier(0)], [], STATUS_TYPES, first, last).days;
				expect(
					days.map((day) => day.date),
					`${zone} ${first}..${last}`
				).toEqual(daysBetweenInclusive(first, last));
			}
		}
	});

	it('the forecast counts each person once a day and gives the first day back as the return date', () => {
		useTimeZone('America/New_York');
		fc.assert(
			fc.property(reportArb, ({ people, entries, start, days }) => {
				const endDate = addDays(start, days - 1);
				const forecast = computeAvailabilityForecast(people, entries, STATUS_TYPES, start, endDate);
				expect(forecast.days.map((day) => day.date)).toEqual(daysBetweenInclusive(start, endDate));
				for (const day of forecast.days) {
					const out = people.filter((person) => coveredBy(entries, person.id, day.date).length > 0);
					expect(day.unavailablePersonnel.map((away) => away.person.id)).toEqual(out.map((person) => person.id));
					expect(day.availableCount + day.unavailableCount).toBe(people.length);
					expect(day.awayByStatus.reduce((sum, status) => sum + status.count, 0)).toBe(day.unavailableCount);
					for (const away of day.unavailablePersonnel) {
						const lastDay = away.returnDate === null ? endDate : addDays(away.returnDate, -1);
						for (const date of daysBetweenInclusive(day.date, lastDay)) {
							expect(coveredBy(entries, away.person.id, date).length).toBeGreaterThan(0);
						}
						if (away.returnDate !== null) {
							expect(away.returnDate <= endDate).toBe(true);
							expect(coveredBy(entries, away.person.id, away.returnDate)).toEqual([]);
						}
					}
				}
			})
		);
	});

	it('assignment load shares add up to the duties on staffed days, and present days count each away day once', () => {
		const type: AssignmentType = {
			id: 'cq',
			name: 'CQ',
			shortName: 'CQ',
			assignTo: 'personnel',
			color: '#000000',
			poolRules: null,
			weekendMode: 'same',
			excusals: [],
			showOnCalendar: true,
			sortOrder: 0
		};
		fc.assert(
			fc.property(
				reportArb,
				fc.array(fc.tuple(fc.integer({ min: -5, max: 45 }), fc.integer({ min: 0, max: 3 })), { maxLength: 20 }),
				({ people, entries, start, days }, duties) => {
					const endDate = addDays(start, days - 1);
					const assignments: DailyAssignment[] = duties.map(([offset, person], index) => ({
						id: `a-${index}`,
						date: addDays(BASE, offset),
						assignmentTypeId: type.id,
						assigneeId: `p-${person % people.length}`
					}));
					const report = computeAssignmentLoad({
						roster: people,
						shown: people,
						assignments,
						assignmentTypes: [type],
						excusals: [],
						poolSpans: [],
						typeIds: new Set([type.id]),
						entries,
						awayStatusTypeIds: AWAY,
						rankCatalog: BUILT_IN_RANK_CATALOG,
						groups: [],
						startDate: start,
						endDate
					});
					const away = entries.filter((entry) => AWAY.has(entry.statusTypeId));
					const span = daysBetweenInclusive(start, endDate);
					for (const row of report.everyone) {
						const awayDays = span.filter((date) => coveredBy(away, row.person.id, date).length > 0).length;
						expect(row.presentDays).toBe(days - awayDays);
					}
					const staffedDuties = assignments.filter(
						(duty) =>
							duty.date >= start &&
							duty.date <= endDate &&
							people.some((person) => coveredBy(away, person.id, duty.date).length === 0)
					).length;
					const shares = report.everyone.reduce((sum, row) => sum + row.expected, 0);
					expect(shares).toBeCloseTo(staffedDuties, 9);
				}
			)
		);
	});

	it('PROVEN by exhaustion: closureDates saves exactly the in-range days for every weekday phase and length -3..420', () => {
		const starts = [
			...daysBetweenInclusive('2026-12-27', '2027-01-02'),
			...daysBetweenInclusive('2028-02-25', '2028-03-02')
		];
		for (const startDate of starts) {
			const span = daysBetweenInclusive(startDate, addDays(startDate, 420));
			const weekdays = span.filter((date) => ![0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay()));
			for (let extra = -3; extra <= 420; extra++) {
				const endDate = addDays(startDate, extra);
				for (const skipWeekends of [false, true]) {
					const kept = extra < 0 ? [] : (skipWeekends ? weekdays : span).filter((date) => date <= endDate);
					const expected =
						extra < 0
							? { ok: false, reason: 'end-before-start' }
							: kept.length > MAX_CLOSURE_DAYS
								? { ok: false, reason: 'too-many-days' }
								: { ok: true, dates: kept };
					const result = closureDates({ startDate, endDate, skipWeekends });
					if (JSON.stringify(result) !== JSON.stringify(expected)) {
						expect.fail(`${startDate}..${endDate} skip=${skipWeekends}: ${JSON.stringify(result).slice(0, 200)}`);
					}
				}
			}
		}
	});

	it('the closure list shows every special day exactly once and counts the past days it folds away', () => {
		const dayArb = fc.record({
			date: dateKey('2026-01-01', '2026-12-31'),
			name: fc.constantFrom('Block leave', 'Training holiday', 'Snow'),
			type: fc.constantFrom<SpecialDay['type']>('org-closure', 'federal-holiday')
		});
		fc.assert(
			fc.property(
				fc.uniqueArray(dayArb, { maxLength: 25, selector: (day) => `${day.date}|${day.type}|${day.name}` }),
				dateKey('2025-06-01', '2027-06-30'),
				(drafts, today) => {
					const days: SpecialDay[] = drafts.map((draft, index) => ({ id: `d-${index}`, ...draft }));
					const view = closureListView(days, 2026, today);
					const idsIn = (months: typeof view.months) =>
						months.flatMap((month) =>
							month.rows.flatMap((row) => (row.kind === 'day' ? [row.day.id] : row.days.map((day) => day.id)))
						);
					const pastIds = view.past ? idsIn(view.past.months) : [];
					expect([...pastIds, ...idsIn(view.months)].sort()).toEqual(days.map((day) => day.id).sort());
					expect(view.past?.dayCount ?? 0).toBe(pastIds.length);
					for (const month of [...(view.past?.months ?? []), ...view.months]) {
						for (const row of month.rows) {
							const members = row.kind === 'day' ? [row.day] : row.days;
							expect(members.every((day) => Number(day.date.slice(5, 7)) - 1 === month.monthIndex)).toBe(true);
						}
					}
				}
			)
		);
	});
});
