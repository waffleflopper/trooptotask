import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Personnel } from '$features/personnel/contracts';
import type { PersonnelTraining, TrainingStatus, TrainingType } from '$features/training/training.types';
import {
	calculateExpirationDate,
	getDelinquentTrainings,
	getTrainingStats,
	getTrainingStatus
} from '$features/training/utils/trainingStatus';
import { dueSoonByType } from '$features/training/utils/dueSoon';
import { renewalTimeline } from '$features/training/utils/trainingRenewalTimeline';
import { buildTrainingBriefing, summarizeTrainingReadiness } from '$features/training/utils/trainingBriefing';
import { buildPersonnelTrainingReadiness } from '$features/training/utils/personnelTrainingItems';
import { validateTrainingTypeDraft, newTrainingTypeDraft } from '$features/training/utils/trainingTypeDraft';
import { currencyStatus } from '$lib/domain/currencyStatus';
import { addDays, daysBetween, fromDayNumber, toDayNumber } from '$lib/utils/dayNumber';

const SEVERITY: Record<TrainingStatus, number> = {
	'not-required': -1,
	exempt: -1,
	'not-completed': -1,
	current: 0,
	'warning-yellow': 1,
	'warning-orange': 2,
	expired: 3
};

const FIRST_DAY = toDayNumber('2023-01-01');
const LAST_DAY = toDayNumber('2070-12-31');
const dateKey = fc.integer({ min: FIRST_DAY, max: LAST_DAY }).map((day) => fromDayNumber(day));

const person: Personnel = {
	id: 'p1',
	rank: 'SGT',
	lastName: 'Able',
	firstName: 'Pat',
	mos: '68W',
	clinicRole: 'Medic',
	groupId: 'g1',
	groupName: 'Alpha'
};

function trainingType(overrides: Partial<TrainingType> = {}): TrainingType {
	return {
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
		archivedAt: null,
		...overrides
	};
}

function record(
	personnelId: string,
	trainingTypeId: string,
	completionDate: string | null,
	expirationDate: string | null = null
): PersonnelTraining {
	return {
		id: `${personnelId}-${trainingTypeId}`,
		personnelId,
		trainingTypeId,
		completionDate,
		expirationDate,
		notes: null,
		certificateUrl: null
	};
}

const validWarnings = fc
	.integer({ min: 1, max: 365 })
	.chain((yellow) => fc.record({ yellow: fc.constant(yellow), orange: fc.integer({ min: 0, max: yellow - 1 }) }));

function isAcceptedByForm(months: number, firstWarningDays: number, finalWarningDays: number): boolean {
	const draft = { ...newTrainingTypeDraft(), name: 'CPR' };
	draft.renewal = { kind: 'months', months, firstWarningDays, finalWarningDays };
	return Object.keys(validateTrainingTypeDraft(draft)).length === 0;
}

function inDaylightSavingZone(run: () => void) {
	return () => {
		const original = process.env.TZ;
		process.env.TZ = 'America/New_York';
		try {
			run();
		} finally {
			if (original === undefined) delete process.env.TZ;
			else process.env.TZ = original;
		}
	};
}

describe('training currency invariants', () => {
	it(
		'PROVEN by exhaustion: for every accepted warning pair with yellow <= 90, status never steps back as days run out',
		inDaylightSavingZone(() => {
			for (const expirationDate of ['2030-03-20', '2030-11-10']) {
				for (let yellow = 1; yellow <= 90; yellow++) {
					for (let orange = 0; orange < yellow; orange++) {
						if (!isAcceptedByForm(12, yellow, orange)) expect.fail(`form rejects yellow ${yellow} orange ${orange}`);
						const type = trainingType({
							expirationDateOnly: true,
							warningDaysYellow: yellow,
							warningDaysOrange: orange
						});
						let previous = -1;
						for (let days = yellow + 2; days >= -2; days--) {
							const asOf = addDays(expirationDate, -days);
							const status = getTrainingStatus(record('p1', 'type-1', null, expirationDate), type, person, asOf);
							const severity = SEVERITY[status.status];
							if (severity < previous || status.daysUntilExpiration !== days) {
								expect.fail(
									`${expirationDate} yellow ${yellow} orange ${orange}: ${days} days left gave ${status.status}`
								);
							}
							previous = severity;
						}
					}
				}
			}
		})
	);

	it('status severity is monotone in asOf for any completion date, cycle and accepted warning pair', () => {
		fc.assert(
			fc.property(
				dateKey,
				fc.integer({ min: 1, max: 120 }),
				validWarnings,
				fc.nat(),
				fc.nat(),
				(completed, months, { yellow, orange }, first, second) => {
					const type = trainingType({ expirationMonths: months, warningDaysYellow: yellow, warningDaysOrange: orange });
					const expires = calculateExpirationDate(completed, months)!;
					const earlierDaysLeft = (first % (yellow + 11)) - 5;
					const laterDaysLeft = earlierDaysLeft - (second % (earlierDaysLeft + 6));
					const statusOn = (daysLeft: number) =>
						getTrainingStatus(record('p1', 'type-1', completed), type, person, addDays(expires, -daysLeft)).status;
					expect(SEVERITY[statusOn(laterDaysLeft)]).toBeGreaterThanOrEqual(SEVERITY[statusOn(earlierDaysLeft)]);
				}
			),
			{ numRuns: 500 }
		);
	});

	it('the expiry day is the last current day: expired exactly when asOf is after the expiration date', () => {
		fc.assert(
			fc.property(
				dateKey,
				fc.integer({ min: 1, max: 120 }),
				fc.integer({ min: -5, max: 5 }),
				(completed, months, k) => {
					const type = trainingType({ expirationMonths: months });
					const expires = calculateExpirationDate(completed, months)!;
					const asOf = addDays(expires, k);
					const status = getTrainingStatus(record('p1', 'type-1', completed), type, person, asOf);
					expect(status.expirationDate).toBe(expires);
					expect(status.daysUntilExpiration).toBe(0 - k);
					expect(status.status === 'expired').toBe(asOf > expires);
				}
			)
		);
	});

	it('PROVEN by exhaustion: a cycle of N months lands on the same day N months later, clamped to month end', () => {
		const first = toDayNumber('2020-01-01');
		const last = toDayNumber('2031-12-31');
		const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
		for (let day = first; day <= last; day++) {
			const completed = fromDayNumber(day);
			const [year, month, date] = completed.split('-').map(Number);
			let previousExpiry = '';
			for (let months = 1; months <= 120; months++) {
				const targetIndex = month - 1 + months;
				const targetYear = year + Math.floor(targetIndex / 12);
				const targetMonth = (targetIndex % 12) + 1;
				const expected = `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(
					Math.min(date, daysIn(targetYear, targetMonth))
				).padStart(2, '0')}`;
				const expiry = calculateExpirationDate(completed, months);
				if (expiry !== expected || expiry <= previousExpiry || expiry <= completed) {
					expect.fail(`${completed} + ${months} months gave ${expiry}, expected ${expected}`);
				}
				previousExpiry = expiry;
			}
		}
	});

	it('a later completion never expires earlier on the same cycle', () => {
		fc.assert(
			fc.property(
				dateKey,
				fc.oneof(fc.integer({ min: 0, max: 3 }), fc.integer({ min: 0, max: 800 })),
				fc.integer({ min: 1, max: 120 }),
				(a, gap, months) => {
					const b = addDays(a, gap);
					expect(calculateExpirationDate(b, months)! >= calculateExpirationDate(a, months)!).toBe(true);
				}
			),
			{ numRuns: 2000 }
		);
	});

	it('renewal timeline warning dates are the first day of each warning window and the expiry is the last ready day', () => {
		fc.assert(
			fc.property(dateKey, fc.integer({ min: 1, max: 120 }), validWarnings, (done, months, { yellow, orange }) => {
				const timeline = renewalTimeline(done, months, yellow, orange)!;
				const type = trainingType({ expirationMonths: months, warningDaysYellow: yellow, warningDaysOrange: orange });
				const statusOn = (asOf: string) => getTrainingStatus(record('p1', 'type-1', done), type, person, asOf).status;
				expect(timeline.expires).toBe(calculateExpirationDate(done, months));
				expect(statusOn(addDays(timeline.expires, 1))).toBe('expired');
				expect(statusOn(timeline.expires)).not.toBe('expired');
				expect(statusOn(timeline.finalWarning)).toBe('warning-orange');
				expect(statusOn(addDays(timeline.finalWarning, -1))).not.toBe('warning-orange');
				expect(statusOn(timeline.firstWarning)).toBe('warning-yellow');
				expect(statusOn(addDays(timeline.firstWarning, -1))).toBe('current');
				expect(timeline.firstWarningShare).toBeGreaterThanOrEqual(0);
				expect(timeline.firstWarningShare).toBeLessThanOrEqual(timeline.finalWarningShare);
				expect(timeline.finalWarningShare).toBeLessThanOrEqual(1);
			})
		);
	});

	it('currencyStatus never reports a record with no completion as current, and a recorded no-expiry item is current forever', () => {
		fc.assert(
			fc.property(fc.option(dateKey, { nil: null }), dateKey, fc.boolean(), (expires, asOf, dateOnly) => {
				const config = { expirationDateOnly: dateOnly, warnBands: [{ id: 'w', withinDays: 30 }] };
				const missing = currencyStatus({ completionDate: null, expirationDate: expires }, config, asOf);
				if (!dateOnly) expect(missing.state).toBe('not-recorded');
				if (!dateOnly && expires === null) {
					expect(currencyStatus({ completionDate: '2020-01-01', expirationDate: null }, config, asOf).state).toBe(
						'current'
					);
				}
			})
		);
	});
});

const rosterArbitrary = fc
	.record({
		people: fc.uniqueArray(
			fc.record({
				id: fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f'),
				groupId: fc.constantFrom('g1', 'g2', null),
				mos: fc.constantFrom('68W', '11B'),
				rank: fc.constantFrom('SGT', 'COL')
			}),
			{ selector: (p) => p.id, maxLength: 6 }
		),
		types: fc.uniqueArray(
			fc.record({
				id: fc.constantFrom('t1', 't2', 't3', 't4'),
				months: fc.option(fc.integer({ min: 1, max: 36 }), { nil: null }),
				dateOnly: fc.boolean(),
				warnings: validWarnings,
				isOptional: fc.boolean(),
				appliesToMos: fc.subarray(['68W', '11B']),
				exempt: fc.subarray(['a', 'b', 'c'])
			}),
			{ selector: (t) => t.id, maxLength: 4 }
		),
		records: fc.array(
			fc.record({
				personnelId: fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f'),
				trainingTypeId: fc.constantFrom('t1', 't2', 't3', 't4'),
				completionDaysAgo: fc.option(fc.integer({ min: -30, max: 1200 }), { nil: null }),
				expiresInDays: fc.option(fc.integer({ min: -100, max: 400 }), { nil: null })
			}),
			{ maxLength: 20 }
		),
		asOf: dateKey
	})
	.map(({ people, types, records: specs, asOf }) => ({
		asOf,
		personnel: people.map((p): Personnel => ({ ...person, ...p, lastName: p.id, groupName: p.groupId ?? '' })),
		types: types.map((t) =>
			trainingType({
				id: t.id,
				name: t.id,
				expirationMonths: t.months,
				expirationDateOnly: t.dateOnly,
				warningDaysYellow: t.warnings.yellow,
				warningDaysOrange: t.warnings.orange,
				isOptional: t.isOptional,
				appliesToMos: t.appliesToMos,
				canBeExempted: t.exempt.length > 0,
				exemptPersonnelIds: t.exempt
			})
		),
		records: [...new Map(specs.map((r) => [`${r.personnelId}-${r.trainingTypeId}`, r])).values()].map((r) =>
			record(
				r.personnelId,
				r.trainingTypeId,
				r.completionDaysAgo === null ? null : addDays(asOf, -r.completionDaysAgo),
				r.expiresInDays === null ? null : addDays(asOf, r.expiresInDays)
			)
		)
	}));

describe('training aggregate invariants', () => {
	it('the delinquent list and the stats agree on every delinquent count', () => {
		fc.assert(
			fc.property(rosterArbitrary, ({ personnel, types, records, asOf }) => {
				const stats = getTrainingStats(personnel, types, records, undefined, asOf);
				const delinquent = getDelinquentTrainings(personnel, types, records, { asOf });
				const count = (status: TrainingStatus) => delinquent.filter((d) => d.statusInfo.status === status).length;
				expect(count('expired')).toBe(stats.expired);
				expect(count('warning-orange')).toBe(stats.warningOrange);
				expect(count('warning-yellow')).toBe(stats.warningYellow);
				expect(count('not-completed')).toBe(stats.notCompleted);
				expect(stats.total).toBe(personnel.length * types.length);
				expect(
					stats.current +
						stats.warningYellow +
						stats.warningOrange +
						stats.expired +
						stats.notCompleted +
						stats.notRequired
				).toBe(stats.total);
			}),
			{ numRuns: 400 }
		);
	});

	it('due soon lists exactly the warning cells, each with days left inside its window, soonest first', () => {
		fc.assert(
			fc.property(rosterArbitrary, ({ personnel, types, records, asOf }) => {
				const stats = getTrainingStats(personnel, types, records, undefined, asOf);
				const groups = dueSoonByType(personnel, types, records, asOf);
				const people = groups.flatMap((group) => group.people);
				expect(people.length).toBe(stats.warningOrange + stats.warningYellow);
				for (const group of groups) {
					const type = types.find((t) => t.id === group.trainingTypeId)!;
					expect(group.people.length).toBeGreaterThan(0);
					group.people.forEach((entry, index) => {
						expect(entry.daysLeft).toBeGreaterThanOrEqual(0);
						expect(entry.daysLeft).toBeLessThanOrEqual(type.warningDaysYellow);
						if (index > 0) expect(entry.daysLeft).toBeGreaterThanOrEqual(group.people[index - 1].daysLeft);
					});
				}
				groups.forEach((group, index) => {
					if (index > 0) expect(group.people[0].daysLeft).toBeGreaterThanOrEqual(groups[index - 1].people[0].daysLeft);
				});
			}),
			{ numRuns: 1500 }
		);
	});

	it('the readiness summary splits applicable requirements into ready and not ready and stays within 0..100', () => {
		fc.assert(
			fc.property(
				rosterArbitrary,
				fc.integer({ min: 0, max: 365 }),
				fc.constantFrom(60, 88, 90, 100),
				({ personnel, types, records, asOf }, horizon, goalPercent) => {
					const summary = summarizeTrainingReadiness({
						personnel,
						types,
						records,
						asOf,
						horizonDays: horizon,
						goalPercent
					});
					expect(summary.today.ready).toBeLessThanOrEqual(summary.today.applicable);
					expect(summary.horizon.ready).toBeLessThanOrEqual(summary.today.ready);
					expect(summary.expired + summary.notRecorded).toBe(summary.today.applicable - summary.today.ready);
					for (const point of [summary.today, summary.horizon]) {
						if (point.applicable === 0) expect(point.percent).toBeNull();
						else {
							expect(point.percent).toBeGreaterThanOrEqual(0);
							expect(point.percent).toBeLessThanOrEqual(100);
							expect(point.percent === 100).toBe(point.ready === point.applicable);
							expect(point.percent! >= goalPercent).toBe(point.band === 'goal');
							expect(point.percent! >= goalPercent - 10).toBe(point.band === 'goal' || point.band === 'near');
						}
					}
				}
			),
			{ numRuns: 400 }
		);
	});

	it('PROVEN by exhaustion: the percent shown agrees with its band for every ready count of 1 to 12 requirements and goals 60, 88, 90 and 100', () => {
		for (let applicable = 1; applicable <= 12; applicable++) {
			const types = Array.from({ length: applicable }, (_, index) =>
				trainingType({ id: `t${index}`, name: `T${index}` })
			);
			for (let ready = 0; ready <= applicable; ready++) {
				const records = types.slice(0, ready).map((type) => record('p1', type.id, '2025-12-01'));
				for (const goalPercent of [60, 88, 90, 100]) {
					const { today } = summarizeTrainingReadiness({
						personnel: [person],
						types,
						records,
						asOf: '2026-01-01',
						horizonDays: 0,
						goalPercent
					});
					if (
						today.ready !== ready ||
						(today.percent === 100) !== (ready === applicable) ||
						today.percent! >= goalPercent !== (today.band === 'goal') ||
						today.percent! >= goalPercent - 10 !== (today.band === 'goal' || today.band === 'near')
					) {
						expect.fail(`${ready}/${applicable} goal ${goalPercent}: ${JSON.stringify(today)}`);
					}
				}
			}
		}
	});

	it('an exempt cell counts in total and in not-required', () => {
		const type = trainingType({ canBeExempted: true, exemptPersonnelIds: ['p1'] });
		expect(getTrainingStats([person], [type], [], undefined, '2026-01-01')).toEqual({
			current: 0,
			warningYellow: 0,
			warningOrange: 0,
			expired: 0,
			notCompleted: 0,
			notRequired: 1,
			total: 1
		});
	});

	it('7 of 8 requirements ready shows 87% and is in the near band of an 88 goal', () => {
		const types = Array.from({ length: 8 }, (_, index) => trainingType({ id: `t${index}`, name: `T${index}` }));
		const records = types.slice(0, 7).map((type) => record('p1', type.id, '2025-12-01'));
		const summary = summarizeTrainingReadiness({
			personnel: [person],
			types,
			records,
			asOf: '2026-01-01',
			horizonDays: 0,
			goalPercent: 88
		});
		expect(summary.today).toEqual({ ready: 7, applicable: 8, percent: 87, band: 'near' });
	});

	it('a lapse inside the horizon never reads as a drop of 0 points, among 200 requirements', () => {
		const personnel = Array.from({ length: 200 }, (_, index) => ({ ...person, id: `p${index}` }));
		const type = trainingType({ expirationDateOnly: true });
		for (const [expired, lapsing, today, horizon, drop, loses] of [
			[0, 1, 100, 99, 1, '1 point'],
			[1, 1, 99, 99, 1, '1 point'],
			[0, 3, 100, 98, 2, '2 points'],
			[1, 0, 99, 99, 0, null]
		] as const) {
			const records = personnel.map(({ id }, index) =>
				record(
					id,
					type.id,
					null,
					index < expired ? '2025-12-01' : index < expired + lapsing ? '2026-01-15' : '2027-01-01'
				)
			);
			const { bottomLine, grid } = buildTrainingBriefing({
				personnel,
				groups: [{ id: 'g1', name: 'Alpha', sortOrder: 0, parentId: null, depth: 1 }],
				types: [type],
				records,
				filters: {},
				asOf: '2026-01-01',
				horizonDays: 30,
				goalPercent: 90,
				rowsBy: 'group',
				scopeName: 'Alpha'
			});
			expect([bottomLine.today.percent, bottomLine.horizon.percent]).toEqual([today, horizon]);
			expect([bottomLine.drop, grid.total.drop, grid.rows[0].drop, grid.rows[0].cells[0].drop]).toEqual([
				drop,
				drop,
				drop,
				drop
			]);
			expect(bottomLine.sentence).toBe(
				loses ? `If no one renews, Alpha loses ${loses} in 30 days.` : 'Nothing lapses before 31 Jan.'
			);
		}
	});

	it('a lapsed optional or not-applicable record never counts against readiness, though the record still shows it expired', () => {
		const records = [record('p1', 'type-1', '2024-01-01')];
		for (const type of [trainingType({ isOptional: true }), trainingType({ appliesToMos: ['91B'] })]) {
			const readiness = buildPersonnelTrainingReadiness({
				person,
				types: [type],
				completions: records,
				history: [],
				asOf: '2026-01-01'
			});
			const briefing = summarizeTrainingReadiness({
				personnel: [person],
				types: [type],
				records,
				asOf: '2026-01-01',
				horizonDays: 0,
				goalPercent: 90
			});
			expect(getTrainingStatus(records[0], type, person, '2026-01-01').status).toBe('expired');
			expect(getDelinquentTrainings([person], [type], records, { asOf: '2026-01-01' })).toEqual([]);
			expect(getTrainingStats([person], [type], records, undefined, '2026-01-01')).toMatchObject({
				expired: 0,
				notRequired: 1
			});
			expect(readiness.items).toEqual([]);
			expect(briefing.today).toEqual({ ready: 0, applicable: 0, percent: null, band: 'none' });
		}
	});
});

describe('training month arithmetic notes', () => {
	it('a leap-day completion on a 12-month cycle expires on 28 Feb and on a 48-month cycle on 29 Feb', () => {
		expect(calculateExpirationDate('2024-02-29', 12)).toBe('2025-02-28');
		expect(calculateExpirationDate('2024-02-29', 48)).toBe('2028-02-29');
		expect(daysBetween('2024-01-31', calculateExpirationDate('2024-01-31', 1)!)).toBe(29);
	});
});
