import { describe, expect, it } from 'vitest';
import type { Group, Personnel } from '$features/personnel/contracts';
import type { PersonnelTraining, TrainingType } from '$features/training/training.types';
import {
	affectedBriefingRequirements,
	buildTrainingBriefing,
	matchBriefingRequirements,
	summarizeTrainingReadiness
} from './trainingBriefing';
import type { TrainingBriefingInput } from './trainingBriefing.types';
import { getReadinessStatus, getTrainingStatus } from './trainingStatus';

const AS_OF = '2026-09-29';
const VALID = '2030-01-01';
const ALPHA = { groupId: 'alpha', groupName: 'Alpha' };
const BRAVO = { groupId: 'bravo', groupName: 'Bravo' };
const CHARLIE = { groupId: 'charlie', groupName: 'Charlie' };

const EXPIRATION_FOR_LAPSE_BUCKET: Record<number, string> = {
	0: '2026-10-01',
	1: '2026-10-08',
	3: '2026-10-22',
	5: '2026-11-07',
	7: '2026-11-20',
	8: '2026-11-27',
	9: '2026-12-04',
	10: '2026-12-12',
	11: '2026-12-17',
	12: '2026-12-25'
};

function person(id: string, overrides: Partial<Personnel> = {}): Personnel {
	return {
		id,
		rank: 'SGT',
		lastName: id,
		firstName: 'Pat',
		mos: '68W',
		clinicRole: 'Medic',
		...ALPHA,
		...overrides
	};
}

function crew(prefix: string, count: number, overrides: Partial<Personnel> = {}): Personnel[] {
	return Array.from({ length: count }, (_, index) => person(`${prefix}${index + 1}`, overrides));
}

function trainingType(id: string, overrides: Partial<TrainingType> = {}): TrainingType {
	return {
		archivedAt: null,
		id,
		name: id,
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
		color: '#000000',
		sortOrder: 0,
		expirationDateOnly: false,
		canBeExempted: false,
		exemptPersonnelIds: [],
		isOptional: false,
		...overrides
	};
}

function record(
	personnelId: string,
	trainingTypeId: string,
	expirationDate: string | null,
	completionDate: string | null = expirationDate
		? `${Number(expirationDate.slice(0, 4)) - 1}${expirationDate.slice(4)}`
		: '2025-01-01'
): PersonnelTraining {
	return {
		id: `record-${personnelId}-${trainingTypeId}`,
		personnelId,
		trainingTypeId,
		completionDate,
		expirationDate,
		notes: null,
		certificateUrl: null
	};
}

function validRecords(people: Personnel[], typeIds: string[]): PersonnelTraining[] {
	return people.flatMap((p) => typeIds.map((typeId) => record(p.id, typeId, VALID)));
}

function flatCatalog(personnel: readonly Personnel[]): Group[] {
	const names = new Map(personnel.flatMap((p) => (p.groupId ? [[p.groupId, p.groupName] as const] : [])));
	return [...names].map(([id, name], sortOrder) => ({ id, name, sortOrder, parentId: null, depth: 1 }));
}

function briefingInput(overrides: Partial<TrainingBriefingInput>): TrainingBriefingInput {
	return {
		personnel: [],
		groups: flatCatalog(overrides.personnel ?? []),
		types: [],
		records: [],
		filters: {},
		horizonDays: 90,
		asOf: AS_OF,
		goalPercent: 90,
		rowsBy: 'group',
		scopeName: 'Test Company',
		...overrides
	};
}

function renew(input: TrainingBriefingInput, keys: Array<[string, string]>): TrainingBriefingInput {
	const renewed = new Set(keys.map(([personId, typeId]) => `${personId}|${typeId}`));
	return {
		...input,
		records: [
			...input.records.filter((r) => !renewed.has(`${r.personnelId}|${r.trainingTypeId}`)),
			...keys.map(([personId, typeId]) => record(personId, typeId, VALID, AS_OF))
		]
	};
}

function requirementKeys(input: TrainingBriefingInput, key: string): Array<[string, string]> | undefined {
	return matchBriefingRequirements(input, { kind: 'focus', key })?.map((r) => [r.personId, r.typeId]);
}

function statusFixture(): TrainingBriefingInput {
	return briefingInput({
		personnel: [person('able', { mos: '68W', ...ALPHA }), person('baker', { mos: '11B', ...BRAVO })],
		types: [
			trainingType('cpr', { name: 'CPR' }),
			trainingType('bls', { name: 'BLS', expirationDateOnly: true, expirationMonths: null }),
			trainingType('never', { name: 'Orientation', expirationMonths: null }),
			trainingType('optional', { name: 'Optional', isOptional: true }),
			trainingType('targeted', { name: 'Targeted', appliesToMos: ['68W'] }),
			trainingType('exemptable', { name: 'Exemptable', canBeExempted: true, exemptPersonnelIds: ['baker'] })
		],
		records: [
			record('able', 'cpr', '2026-12-27', '2025-12-27'),
			record('baker', 'cpr', '2026-12-28', '2025-12-28'),
			record('able', 'bls', '2026-10-10', null),
			record('able', 'never', null, null),
			record('baker', 'never', null, '2020-01-01'),
			record('able', 'optional', '2025-01-01'),
			record('able', 'targeted', '2026-09-28', '2025-09-28'),
			record('baker', 'targeted', '2027-01-01', '2026-01-01'),
			record('able', 'exemptable', null, '2026-01-01'),
			record('baker', 'exemptable', '2025-01-01')
		]
	});
}

describe('summarizeTrainingReadiness', () => {
	it('counts missing required records apart from expired ones and skips optional, exempt and inapplicable ones', () => {
		const fixture = statusFixture();
		const summary = summarizeTrainingReadiness({ ...fixture, horizonDays: 90, goalPercent: 90 });

		expect([summary.expired, summary.notRecorded, summary.lapsing]).toEqual([1, 1, 2]);
	});
});

describe('buildTrainingBriefing readiness ledger', () => {
	it('counts current and expiring as ready and excludes optional, exempt and inapplicable requirements', () => {
		const briefing = buildTrainingBriefing(statusFixture());

		expect(briefing.bottomLine).toEqual({
			scopeName: 'Test Company',
			soldierCount: 2,
			asOf: AS_OF,
			asOfLabel: '29 Sep 2026',
			horizonEnd: '2026-12-28',
			horizonEndLabel: '28 Dec',
			today: { ready: 6, applicable: 8, percent: 75, band: 'below' },
			horizon: { ready: 4, applicable: 8, percent: 50, band: 'critical' },
			drop: 25,
			expired: 1,
			notRecorded: 1,
			lapsing: 2,
			sentence: 'If no one renews, Test Company loses 25 points in 90 days.'
		});
		expect(briefing.typeRisk).toEqual([
			{ typeId: 'bls', name: 'BLS', applicable: 2, notReady: 1, lapsing: 1 },
			{ typeId: 'cpr', name: 'CPR', applicable: 2, notReady: 0, lapsing: 1 },
			{ typeId: 'targeted', name: 'Targeted', applicable: 1, notReady: 1, lapsing: 0 },
			{ typeId: 'never', name: 'Orientation', applicable: 2, notReady: 0, lapsing: 0 },
			{ typeId: 'exemptable', name: 'Exemptable', applicable: 1, notReady: 0, lapsing: 0 }
		]);
	});

	it('does not let a lapsed optional or not-applicable record lower the percent, even in an MOS-filtered view', () => {
		const input = briefingInput({
			personnel: [person('able', { mos: '68W' }), person('baker', { mos: '11B' })],
			types: [
				trainingType('cpr'),
				trainingType('targeted', { appliesToMos: ['68W'] }),
				trainingType('optional', { isOptional: true })
			],
			records: [
				record('able', 'cpr', VALID),
				record('baker', 'cpr', VALID),
				record('able', 'targeted', VALID),
				record('baker', 'targeted', '2026-09-28', '2025-09-28'),
				record('baker', 'optional', '2026-09-28', '2025-09-28')
			]
		});
		const todayFor = (filters: TrainingBriefingInput['filters']) =>
			buildTrainingBriefing({ ...input, filters }).bottomLine.today;

		expect(getTrainingStatus(input.records[3], input.types[1], input.personnel[1], AS_OF).status).toBe('expired');
		expect(todayFor({})).toEqual({ ready: 3, applicable: 3, percent: 100, band: 'goal' });
		expect(todayFor({ mos: ['11B'] })).toEqual({ ready: 1, applicable: 1, percent: 100, band: 'goal' });
	});

	it('lapses a requirement expiring the day before the horizon end but not one expiring on it', () => {
		const input = statusFixture();

		expect(matchBriefingRequirements(input, { kind: 'cell', rowKey: null, typeId: 'cpr' })).toEqual([
			{
				personId: 'able',
				typeId: 'cpr',
				rowKey: 'alpha',
				status: 'current',
				label: 'Current',
				completionDate: '2025-12-27',
				expirationDate: '2026-12-27',
				readyToday: true,
				lapseDate: '2026-12-28',
				lapsesInHorizon: true
			}
		]);
	});

	it('lists every affected requirement across the page, leaving out quiet, optional, exempt and inapplicable ones', () => {
		expect(
			affectedBriefingRequirements(statusFixture()).map((r) => [r.personId, r.typeId, r.status, r.expirationDate])
		).toEqual([
			['baker', 'bls', 'not-completed', null],
			['able', 'targeted', 'expired', '2026-09-28'],
			['able', 'bls', 'warning-orange', '2026-10-10'],
			['able', 'cpr', 'current', '2026-12-27']
		]);
	});
});

describe('buildTrainingBriefing forecast', () => {
	function bucketEdgeFixture(): TrainingBriefingInput {
		const input = statusFixture();
		return {
			...input,
			personnel: [...input.personnel, person('carl'), person('dana')],
			records: [
				...input.records,
				record('carl', 'cpr', '2026-10-05'),
				record('dana', 'cpr', '2026-10-06'),
				...validRecords([person('carl'), person('dana')], ['bls', 'never', 'targeted', 'exemptable'])
			]
		};
	}

	it('counts each lapse in the weekly bucket that holds its lapse date, with a short final bucket', () => {
		const briefing = buildTrainingBriefing(bucketEdgeFixture());

		expect(briefing.forecast.buckets.map((bucket) => bucket.lapses)).toEqual([1, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
		expect(briefing.forecast.buckets[0]).toMatchObject({
			startDate: '2026-09-30',
			endDate: '2026-10-06',
			label: '30 Sep – 6 Oct'
		});
		expect(briefing.forecast.buckets[12]).toMatchObject({
			startDate: '2026-12-23',
			endDate: '2026-12-28',
			label: '23 Dec – 28 Dec'
		});
	});

	it('matches the readiness rollup of getTrainingStatus at every weekly point', () => {
		const input = bucketEdgeFixture();
		const briefing = buildTrainingBriefing(input);
		const readyStates = ['current', 'warning-yellow', 'warning-orange'];

		const rollupOn = (date: string) => {
			let ready = 0;
			let applicable = 0;
			for (const p of input.personnel) {
				for (const type of input.types.filter((t) => !t.isOptional)) {
					const training = input.records.find((r) => r.personnelId === p.id && r.trainingTypeId === type.id);
					const { status } = getReadinessStatus(training, type, p, date);
					if (status === 'not-required' || status === 'exempt') continue;
					applicable++;
					if (readyStates.includes(status)) ready++;
				}
			}
			return { ready, applicable };
		};

		expect(briefing.forecast.points.map((point) => point.date)).toEqual([
			'2026-09-29',
			'2026-10-06',
			'2026-10-13',
			'2026-10-20',
			'2026-10-27',
			'2026-11-03',
			'2026-11-10',
			'2026-11-17',
			'2026-11-24',
			'2026-12-01',
			'2026-12-08',
			'2026-12-15',
			'2026-12-22',
			'2026-12-28'
		]);
		for (const point of briefing.forecast.points) {
			const rollup = rollupOn(point.date);
			expect({ date: point.date, ready: point.ready }).toEqual({ date: point.date, ready: rollup.ready });
			expect(rollup.applicable).toBe(briefing.bottomLine.today.applicable);
		}
		expect(briefing.forecast.points.map((point) => point.ready)).toEqual([
			16, 15, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 13, 12
		]);
	});

	it.each([
		[30, 5, '2026-10-29', '28 Oct – 29 Oct'],
		[60, 9, '2026-11-28', '25 Nov – 28 Nov'],
		[90, 13, '2026-12-28', '23 Dec – 28 Dec'],
		[180, 26, '2027-03-28', '24 Mar – 28 Mar']
	])('splits a %i-day horizon into %i weekly buckets ending on %s', (horizonDays, bucketCount, end, lastLabel) => {
		const briefing = buildTrainingBriefing({ ...statusFixture(), horizonDays });

		expect(briefing.forecast.buckets).toHaveLength(bucketCount);
		expect(briefing.forecast.buckets.at(-1)).toMatchObject({ endDate: end, label: lastLabel });
		expect(briefing.forecast.points).toHaveLength(bucketCount + 1);
		expect(briefing.forecast.points.at(-1)?.date).toBe(end);
		expect(briefing.bottomLine.horizonEnd).toBe(end);
	});

	it.each([
		['America/New_York', '2026-10-30', 7, '2026-11-02', '2026-11-03', '2026-11-06'],
		['America/New_York', '2026-03-07', 7, '2026-03-08', '2026-03-09', '2026-03-14'],
		['UTC', '2028-02-27', 7, '2028-02-28', '2028-02-29', '2028-03-05'],
		['UTC', '2026-01-31', 30, '2026-02-28', '2026-03-01', '2026-03-02']
	])('walks calendar days in %s from %s', (timeZone, asOf, horizonDays, expiration, lapseDate, horizonEnd) => {
		const originalTimeZone = process.env.TZ;
		process.env.TZ = timeZone;
		try {
			const input = briefingInput({
				asOf,
				horizonDays,
				personnel: [person('able')],
				types: [trainingType('cpr')],
				records: [record('able', 'cpr', expiration)]
			});

			expect(buildTrainingBriefing(input).bottomLine.horizonEnd).toBe(horizonEnd);
			expect(matchBriefingRequirements(input, { kind: 'cell', rowKey: null, typeId: 'cpr' })?.[0].lapseDate).toBe(
				lapseDate
			);
		} finally {
			if (originalTimeZone === undefined) delete process.env.TZ;
			else process.env.TZ = originalTimeZone;
		}
	});
});

describe('buildTrainingBriefing hot-spot grid', () => {
	function rosterFixture(): TrainingBriefingInput {
		const excluded = { excludedMos: ['42A'] };
		const personnel = [
			person('p1', { ...ALPHA, mos: '68W', clinicRole: 'Medic', rank: 'SGT' }),
			person('p2', { ...ALPHA, mos: '11B', clinicRole: 'Ops: Night', rank: 'SPC' }),
			person('p3', { ...BRAVO, mos: '68W', clinicRole: 'Medic', rank: 'SPC' }),
			person('p4', { groupId: null, groupName: '', mos: '', clinicRole: 'Ops: Night', rank: 'PFC' }),
			person('p5', { ...CHARLIE, mos: '42A', clinicRole: 'Clerk', rank: 'PVT' })
		];
		return briefingInput({
			personnel,
			types: [
				trainingType('bls', { name: 'BLS', sortOrder: 5, ...excluded }),
				trainingType('cpr', { name: 'CPR', sortOrder: 1, ...excluded }),
				trainingType('opt', { name: 'Optional', isOptional: true })
			],
			records: [
				record('p1', 'bls', VALID),
				record('p1', 'cpr', VALID),
				record('p2', 'bls', VALID),
				record('p4', 'bls', VALID),
				record('p4', 'cpr', VALID),
				record('p3', 'opt', VALID)
			]
		});
	}

	const rowSummary = (input: TrainingBriefingInput) => {
		const grid = buildTrainingBriefing(input).grid;
		return {
			columns: grid.columns.map((column) => column.typeId),
			rows: grid.rows.map((row) => [row.key, row.label, row.today.percent]),
			total: grid.total.today.percent
		};
	};

	it('applies group, rank, multi-select MOS and role, and training type filters', () => {
		const filtered = (filters: TrainingBriefingInput['filters']) => rowSummary({ ...rosterFixture(), filters });

		expect(filtered({ mos: ['68W'] }).total).toBe(50);
		expect(filtered({ mos: ['68W', ''] }).rows.map((row) => row[0])).toEqual(['bravo', 'alpha', 'unassigned']);
		expect(filtered({ groupIds: ['alpha'], role: ['Ops: Night'] }).rows).toEqual([['alpha', 'Alpha', 50]]);
		expect(filtered({ rank: 'SPC', mos: [], role: [] }).rows.map((row) => row[0])).toEqual(['bravo', 'alpha']);
		expect(filtered({ trainingTypeIds: ['cpr'] })).toMatchObject({ columns: ['cpr'], total: 50 });
		expect(filtered({ trainingTypeIds: ['opt'] })).toMatchObject({ columns: [], total: null });
	});

	it('marks a cell whose displayed drop reaches the alert threshold', () => {
		const people = crew('s', 22, ALPHA);
		const input = briefingInput({
			personnel: people,
			types: [trainingType('cpr', { name: 'CPR' })],
			records: people.map((p, index) => record(p.id, 'cpr', index < 2 ? '2026-10-01' : VALID))
		});

		const [cell] = buildTrainingBriefing(input).grid.rows[0].cells;

		expect(cell).toMatchObject({ today: { percent: 100 }, horizon: { percent: 90 }, drop: 10, dropAlert: true });
	});
});

describe('buildTrainingBriefing focus areas', () => {
	function waveFixture(completions: string[]): TrainingBriefingInput {
		const alpha = crew('a', 8, ALPHA);
		const bravo = crew('b', 4, BRAVO);
		const lapsing: PersonnelTraining[] = [
			...completions.map((completion, index) =>
				record(`a${index + 1}`, 'cpr', EXPIRATION_FOR_LAPSE_BUCKET[3], completion)
			),
			record('b1', 'bls', '2026-10-25'),
			record('b2', 'acft', '2026-12-10')
		];
		const lapsingKeys = new Set(lapsing.map((r) => `${r.personnelId}|${r.trainingTypeId}`));
		return briefingInput({
			personnel: [...alpha, ...bravo],
			types: [
				trainingType('cpr', { name: 'CPR' }),
				trainingType('bls', { name: 'BLS' }),
				trainingType('acft', { name: 'ACFT' })
			],
			records: [
				...lapsing,
				...validRecords([...alpha, ...bravo], ['cpr', 'bls', 'acft']).filter(
					(r) => !lapsingKeys.has(`${r.personnelId}|${r.trainingTypeId}`)
				)
			]
		});
	}

	const sharedCompletions = Array.from({ length: 6 }, () => '2025-10-22');
	const waveKeys: Array<[string, string]> = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'].map((id) => [id, 'cpr']);

	it('matches what-if numbers to a rebuild with the focus records renewed', () => {
		const input = waveFixture(sharedCompletions);

		expect(requirementKeys(input, 'wave')).toEqual(waveKeys);
		expect(requirementKeys(input, 'row:group:bravo')).toEqual([
			['b1', 'bls'],
			['b2', 'acft']
		]);
		expect(buildTrainingBriefing(renew(input, waveKeys)).bottomLine.horizon.percent).toBe(94);
		const renewedBravo = buildTrainingBriefing(
			renew(input, [
				['b1', 'bls'],
				['b2', 'acft']
			])
		);
		expect(renewedBravo.grid.rows.find((row) => row.key === 'bravo')?.horizon.percent).toBe(100);
	});

	it('divides the standing-gap soldiers by the whole filtered population, not the applicable requirements', () => {
		const medics = crew('m', 5, { ...ALPHA, mos: '68W' });
		const riflemen = crew('r', 5, { ...BRAVO, mos: '11B' });
		const briefing = buildTrainingBriefing(
			briefingInput({
				personnel: [...medics, ...riflemen],
				types: [
					trainingType('cert', { name: 'Cert', appliesToMos: ['68W'], canBeExempted: true, exemptPersonnelIds: ['m5'] })
				],
				records: validRecords(medics.slice(1, 4), ['cert'])
			})
		);

		expect(briefing.typeRisk).toEqual([{ typeId: 'cert', name: 'Cert', applicable: 4, notReady: 1, lapsing: 0 }]);
		expect(briefing.focus.areas.map((area) => [area.body, area.whatIf.chip])).toEqual([
			[
				'1 soldier is already not ready, 10% of Test Company. Alpha holds more than half of them.',
				'ALL RENEWED · 28 Dec forecast 75% → 100%'
			]
		]);
	});

	it('counts soldiers due for both row types and resolves role keys containing colons', () => {
		const night = { clinicRole: 'Medic: Night' };
		const personnel = crew('a', 5, night);
		const lapses = [
			record('a1', 'cpr', EXPIRATION_FOR_LAPSE_BUCKET[1]),
			record('a1', 'bls', EXPIRATION_FOR_LAPSE_BUCKET[5]),
			record('a2', 'cpr', EXPIRATION_FOR_LAPSE_BUCKET[8]),
			record('a3', 'bls', EXPIRATION_FOR_LAPSE_BUCKET[10]),
			record('a4', 'acft', EXPIRATION_FOR_LAPSE_BUCKET[12])
		];
		const lapsingKeys = new Set(lapses.map((r) => `${r.personnelId}|${r.trainingTypeId}`));
		const input = briefingInput({
			personnel,
			rowsBy: 'role',
			types: [
				trainingType('cpr', { name: 'CPR' }),
				trainingType('bls', { name: 'BLS' }),
				trainingType('acft', { name: 'ACFT' })
			],
			records: [
				...lapses,
				...validRecords(personnel, ['cpr', 'bls', 'acft']).filter(
					(r) => !lapsingKeys.has(`${r.personnelId}|${r.trainingTypeId}`)
				)
			]
		});
		const rowKeys: Array<[string, string]> = [
			['a1', 'cpr'],
			['a1', 'bls'],
			['a2', 'cpr'],
			['a3', 'bls']
		];

		expect(buildTrainingBriefing(input).focus.areas).toEqual([
			{
				kind: 'row',
				key: 'row:role:Medic: Night',
				title: 'Medic: Night — CPR and BLS',
				body: 'Medic: Night falls from 100% to 66% by 28 Dec. 1 soldier is due for both.',
				whatIf: { chip: 'ALL RENEWED · Medic: Night 28 Dec forecast 66% → 93%', before: 66, after: 93 },
				requirementCount: 4,
				soldierCount: 3,
				linkLabel: 'View 3 soldiers',
				rowKey: 'Medic: Night',
				typeIds: ['cpr', 'bls']
			}
		]);
		expect(requirementKeys(input, 'row:role:Medic: Night')).toEqual(rowKeys);
		expect(matchBriefingRequirements(input, { kind: 'focus', key: 'row:role:Medic' })).toBeNull();
		const renewed = buildTrainingBriefing(renew(input, rowKeys));
		expect(renewed.grid.rows[0].horizon.percent).toBe(93);
	});
});

describe('buildTrainingBriefing Group rows', () => {
	const group = (id: string, name: string, parentId: string | null, depth: 1 | 2 | 3, sortOrder = 0): Group => ({
		id,
		name,
		sortOrder,
		parentId,
		depth
	});
	const platoon = group('plt', '1st Platoon', null, 1, 0);
	const squad1 = group('sq1', '1st Squad', 'plt', 2, 0);
	const alpha = group('ta', 'Alpha Team', 'sq1', 3, 0);
	const bravo = group('tb', 'Bravo Team', 'sq1', 3, 1);
	const squad2 = group('sq2', '2nd Squad', 'plt', 2, 1);
	const section = group('hq', 'HQ Section', null, 1, 1);
	const catalog = [platoon, squad1, alpha, bravo, squad2, section];
	const member = (id: string, home: Group | null) =>
		person(id, { groupId: home?.id ?? null, groupName: home?.name ?? '' });
	const personnel = [
		member('p1', platoon),
		member('p2', platoon),
		member('s1', squad1),
		member('t1', alpha),
		member('t2', alpha),
		member('t3', alpha),
		member('b1', bravo),
		member('b2', bravo),
		member('q1', squad2),
		member('q2', squad2),
		member('h1', section),
		member('h2', section),
		member('h3', section),
		member('u1', null)
	];
	const ready = ['p1', 's1', 't1', 't2', 'b1', 'b2', 'q2', 'h1', 'h3', 'u1'];

	function grid(groups: Group[], scoped: Personnel[] = personnel) {
		const input = briefingInput({
			personnel: scoped,
			groups,
			types: [trainingType('cpr')],
			records: ready.map((id) => record(id, 'cpr', VALID))
		});
		const { sets, total } = buildTrainingBriefing(input).grid;
		const line = (row: (typeof sets)[number]['top']) => [
			row.label,
			row.level,
			row.subtotal,
			row.soldierCount,
			`${row.today.ready}/${row.today.applicable}`
		];
		const leaves = sets.flatMap((set) => [set.top, ...set.below]).filter((row) => !row.subtotal);
		return {
			input,
			on: sets.flatMap((set) => [set.top, ...set.below]).map(line),
			off: sets.map((set) => line(set.top)),
			leafTotal: `${leaves.reduce((sum, row) => sum + row.soldierCount, 0)} ${leaves.reduce((sum, row) => sum + row.today.ready, 0)}/${leaves.reduce((sum, row) => sum + row.today.applicable, 0)}`,
			total: `${total.soldierCount} ${total.today.ready}/${total.today.applicable}`
		};
	}

	it('opens a cell on the subtree of a Group row and on the HQ row alone', () => {
		const { input } = grid(catalog);
		const people = (rowKey: string) =>
			matchBriefingRequirements(input, { kind: 'cell', rowKey, typeId: 'cpr' })?.map((row) => row.personId);

		expect(people('plt')).toEqual(['p2', 'q1', 't3']);
		expect(people('hq:plt')).toEqual(['p2']);
		expect(people('ta')).toEqual(['t3']);
	});
});
