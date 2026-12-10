import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { coverageWindow } from '$features/personnel/counselingCoverage';
import { planPersonnelFieldChange, withFieldChange } from '$features/personnel/personnelFieldChange';
import {
	comparePersonnelByCatalogRankThenName,
	comparePersonnelByRankThenName
} from '$features/personnel/personnelRank';
import {
	buildAvailablePersonnelSlug,
	buildPersonnelSlugBase,
	conflictingPersonnelSlug
} from '$features/personnel/personnelSlug.server';
import type { Personnel } from '$features/personnel/personnel.types';
import { matchesPersonSearch, matchesSearchTokens, type PersonSearchEntry } from '$features/personnel/personSearch';
import { BUILT_IN_RANK_CATALOG, compareRankCodes } from '$features/personnel/rankCatalog';
import { rankCodesForOptions } from '$features/personnel/rankOptions';
import { evaluateUpcomingLosses, isInLossWindow } from '$features/personnel/upcomingLoss';
import { fromDayNumber, toDayNumber } from '$lib/utils/dayNumber';

const SLUG_SHAPE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CODES = BUILT_IN_RANK_CATALOG.map((entry) => entry.code);
const TRICKY_NAMES = [
	'Garcia',
	'garcia',
	'García',
	'Garci\u0301a',
	"O'Brien",
	'Smith-Jones',
	'Ab Rahman',
	'',
	' ',
	'李'
];
const sign = (value: number) => Math.sign(value) || 0;

const nameText = fc.oneof(fc.constantFrom(...TRICKY_NAMES), fc.string({ unit: 'binary', maxLength: 12 }));
const rankText = fc.oneof(fc.constantFrom(...CODES), fc.constantFrom('cpt', ' SGT ', 'XO', ''), fc.string());
const rankedPerson = fc.record({ id: fc.uuid(), rank: rankText, lastName: nameText, firstName: nameText });
const threePeople = fc.uniqueArray(rankedPerson, { minLength: 3, maxLength: 3, selector: (person) => person.id });

function expectStrictTotalOrder<T extends { id: string }>(compare: (a: T, b: T) => number, [a, b, c]: T[]) {
	for (const [x, y] of [
		[a, b],
		[b, c],
		[a, c]
	]) {
		expect(sign(compare(x, y))).toBe(-sign(compare(y, x)));
		expect(compare(x, y)).not.toBe(0);
	}
	if (compare(a, b) < 0 && compare(b, c) < 0) expect(compare(a, c)).toBeLessThan(0);
	if (compare(a, b) > 0 && compare(b, c) > 0) expect(compare(a, c)).toBeGreaterThan(0);
}

describe('personnel invariants', () => {
	describe('slugs (personnelSlug.server.ts)', () => {
		it('PROVEN by argument: the slug base is a non-empty run of [a-z0-9] words joined by single dashes', () => {
			fc.assert(
				fc.property(nameText, nameText, (lastName, firstName) => {
					expect(buildPersonnelSlugBase({ lastName, firstName })).toMatch(SLUG_SHAPE);
				})
			);
		});

		it('the slug base does not depend on letter case or Unicode normalization form', () => {
			fc.assert(
				fc.property(nameText, nameText, (lastName, firstName) => {
					const base = buildPersonnelSlugBase({ lastName, firstName });
					for (const form of ['NFC', 'NFD'] as const) {
						expect(
							buildPersonnelSlugBase({ lastName: lastName.normalize(form), firstName: firstName.normalize(form) })
						).toBe(base);
					}
					expect(buildPersonnelSlugBase({ lastName: lastName.toLowerCase(), firstName: firstName.toLowerCase() })).toBe(
						base
					);
				})
			);
		});

		it('PROVEN by argument: an available slug is never in the used set, and assigning a batch in turn gives distinct slugs', () => {
			fc.assert(
				fc.property(
					fc.array(fc.tuple(nameText, nameText), { maxLength: 20 }),
					fc.array(fc.constantFrom('garcia', 'garcia-2', 'garcia-3', 'smith', 'personnel', 'personnel-2')),
					(names, existing) => {
						const reserved = new Set<string>(existing);
						const picked: string[] = [];
						for (const [lastName, firstName] of names) {
							const base = buildPersonnelSlugBase({ lastName, firstName });
							const slug = buildAvailablePersonnelSlug(base, reserved);
							expect(reserved.has(slug)).toBe(false);
							if (!reserved.has(base)) expect(slug).toBe(base);
							reserved.add(slug);
							picked.push(slug);
						}
						expect(new Set(picked).size).toBe(picked.length);
					}
				)
			);
		});

		it('every generated slug parses back out of the Postgres unique-violation details for its organization', () => {
			fc.assert(
				fc.property(fc.uuid(), nameText, nameText, fc.integer({ min: 0, max: 50 }), (orgId, lastName, firstName, n) => {
					const base = buildPersonnelSlugBase({ lastName, firstName });
					const slug = n < 2 ? base : `${base}-${n}`;
					const error = {
						code: '23505',
						message: 'duplicate key value violates unique constraint "personnel_org_slug_key"',
						details: `Key (organization_id, slug)=(${orgId}, ${slug}) already exists.`
					};
					expect(conflictingPersonnelSlug(error, orgId, new Set([slug]))).toBe(slug);
				})
			);
		});
	});

	describe('rank order (rankCatalog.ts, personnelRank.ts)', () => {
		it('PROVEN by exhaustion: compareRankCodes is a strict total order on all built-in rank codes in both directions', () => {
			const sorted = CODES.toSorted((a, b) => compareRankCodes(a, b));
			for (let i = 0; i < sorted.length; i++) {
				for (let j = 0; j < sorted.length; j++) {
					const forward = sign(compareRankCodes(sorted[i], sorted[j]));
					const backward = sign(compareRankCodes(sorted[i], sorted[j], { direction: 'lowest-to-highest' }));
					if (forward !== sign(i - j) || backward !== -forward) {
						expect.fail(`${sorted[i]} vs ${sorted[j]} gave ${forward}/${backward} at positions ${i}/${j}`);
					}
				}
			}
		});

		it('comparePersonnelByRankThenName is antisymmetric, transitive and zero only for the same id', () => {
			fc.assert(fc.property(threePeople, (people) => expectStrictTotalOrder(comparePersonnelByRankThenName, people)));
		});

		it('comparePersonnelByCatalogRankThenName is antisymmetric, transitive and zero only for the same id', () => {
			fc.assert(
				fc.property(threePeople, (people) => expectStrictTotalOrder(comparePersonnelByCatalogRankThenName, people))
			);
		});

		it('PROVEN by exhaustion: roster rank order agrees with catalog order on every pair of built-in rank codes, for every service', () => {
			const at = (rank: string) => ({ id: rank, rank, lastName: 'Allen', firstName: 'A' });
			for (const a of CODES) {
				for (const b of CODES) {
					if (a === b) continue;
					if (sign(comparePersonnelByRankThenName(at(a), at(b))) !== sign(compareRankCodes(a, b))) {
						expect.fail(`${a} vs ${b} disagree`);
					}
				}
			}
		});

		it('a roster of mixed services lists people in catalog rank order, then by name', () => {
			const mixed = fc.array(
				fc.record({
					id: fc.uuid(),
					rank: fc.constantFrom('PV1', 'SGT', 'PO1', 'ENS', 'CAPT', 'CIV', 'AB', 'MAJ', 'XO'),
					lastName: nameText,
					firstName: nameText
				}),
				{ maxLength: 12 }
			);
			fc.assert(
				fc.property(mixed, (people) => {
					const sorted = people.toSorted(comparePersonnelByRankThenName);
					for (let i = 1; i < sorted.length; i++) {
						expect(compareRankCodes(sorted[i - 1].rank, sorted[i].rank)).toBeLessThanOrEqual(0);
					}
					expect(sorted.map((p) => p.id)).toEqual(
						people.toSorted(comparePersonnelByCatalogRankThenName).map((p) => p.id)
					);
				})
			);
		});

		it('a Navy E-6 sorts above an Army E-1, and a Captain above an Ensign in a Navy-only roster', () => {
			const at = (rank: string, lastName: string) => ({ id: lastName, rank, lastName, firstName: 'A' });
			expect(comparePersonnelByRankThenName(at('PO1', 'Adams'), at('PV1', 'Baker'))).toBeLessThan(0);
			const people = [at('ENS', 'Allen'), at('CAPT', 'Young')];
			expect(people.toSorted(comparePersonnelByRankThenName).map((p) => p.rank)).toEqual(['CAPT', 'ENS']);
		});
	});

	describe('search (personSearch.ts)', () => {
		const words = fc.oneof(fc.constantFrom('sgt', 'garcia', 'gar', '1st', 'plt', 'é', ''), fc.string());
		const fields = fc.array(fc.oneof(fc.constantFrom('SGT', 'García', '1st Platoon'), fc.string(), fc.constant(null)), {
			maxLength: 5
		});

		it('a person is found by their own name whatever Unicode form the name and the query are in', () => {
			const entry = (firstName: string, lastName: string): PersonSearchEntry => ({
				id: 'p1',
				slug: 'p1',
				rank: 'SGT',
				firstName,
				lastName,
				groupName: null
			});
			const forms = ['NFC', 'NFD', 'NFKC', 'NFKD'] as const;
			fc.assert(
				fc.property(nameText, nameText, (firstName, lastName) => {
					for (const saved of forms) {
						for (const typed of forms) {
							const person = entry(firstName.normalize(saved), lastName.normalize(saved));
							expect(matchesPersonSearch(person, firstName.normalize(typed))).toBe(true);
							expect(matchesPersonSearch(person, lastName.normalize(typed))).toBe(true);
						}
					}
				})
			);
			expect(matchesPersonSearch(entry('Jose\u0301', 'Garcia'), 'José')).toBe(true);
		});

		it('adding search words never widens the match, and an empty query matches everyone', () => {
			fc.assert(
				fc.property(fields, words, words, (haystack, first, second) => {
					if (matchesSearchTokens(haystack, `${first} ${second}`)) {
						expect(matchesSearchTokens(haystack, first)).toBe(true);
						expect(matchesSearchTokens(haystack, second)).toBe(true);
					}
					expect(matchesSearchTokens(haystack, '  ')).toBe(true);
				})
			);
		});
	});

	describe('bulk field change (personnelFieldChange.ts)', () => {
		const padded = fc.oneof(fc.constantFrom('SGT', ' SGT ', '68W', 'Medic', '2027-05-01', ''), fc.string());
		const person = fc.record({
			id: fc.uuid(),
			rank: padded,
			lastName: fc.constant('Garcia'),
			firstName: fc.constant('Luis'),
			mos: padded,
			clinicRole: padded,
			ets: fc.option(padded, { nil: null }),
			groupId: fc.constant(null),
			groupName: fc.constant('')
		});
		const serverValue = fc
			.oneof(fc.constantFrom('SGT', '68W', 'Medic', '2027-05-01'), fc.string())
			.map((value) => value.trim())
			.filter(Boolean);
		const change = fc
			.tuple(fc.constantFrom('rank', 'mos', 'clinicRole', 'ets') as fc.Arbitrary<'rank'>, serverValue)
			.map(([field, value]) => ({ field, value }));

		it('applying a planned change and planning it again changes nobody (idempotent for server-trimmed values)', () => {
			fc.assert(
				fc.property(fc.array(person, { maxLength: 8 }), change, (people: Personnel[], fieldChange) => {
					const plan = planPersonnelFieldChange(people, fieldChange);
					expect(plan.changing.length + plan.alreadySet).toBe(people.length);
					const changingIds = new Set(plan.changing.map(({ person }) => person.id));
					const after = people.map((p) => (changingIds.has(p.id) ? withFieldChange(p, fieldChange) : p));
					expect(planPersonnelFieldChange(after, fieldChange)).toEqual({ changing: [], alreadySet: people.length });
				})
			);
		});
	});

	describe('upcoming losses (upcomingLoss.ts)', () => {
		const TODAY = toDayNumber('2026-12-06');
		const day = fc.integer({ min: TODAY - 400, max: TODAY + 400 }).map(fromDayNumber);
		const candidate = fc.record({
			id: fc.uuid(),
			rank: fc.constantFrom('SGT', 'PV1'),
			lastName: fc.constant('Garcia'),
			ets: fc.option(day, { nil: null }),
			deros: fc.option(day, { nil: null }),
			groupId: fc.constant(null)
		});

		it('a person is listed exactly when ETS or DEROS is in the window, once, at the nearest date, sorted by days left', () => {
			fc.assert(
				fc.property(
					fc.uniqueArray(candidate, { maxLength: 10, selector: (person) => person.id }),
					fc.integer({ min: 0, max: 365 }),
					(people, window) => {
						const today = fromDayNumber(TODAY);
						const records = evaluateUpcomingLosses(people, window, today);
						const expected = people.filter(
							(person) => isInLossWindow(person.ets, today, window) || isInLossWindow(person.deros, today, window)
						);
						expect(records.map((record) => record.personId).toSorted()).toEqual(
							expected.map((person) => person.id).toSorted()
						);
						for (const [index, record] of records.entries()) {
							const person = people.find((candidate) => candidate.id === record.personId)!;
							const inWindow = [person.ets, person.deros].filter((date) => isInLossWindow(date, today, window));
							const nearest = Math.min(...inWindow.map((date) => toDayNumber(date!) - TODAY));
							expect(record.daysRemaining).toBe(nearest);
							if (index > 0) expect(record.daysRemaining).toBeGreaterThanOrEqual(records[index - 1].daysRemaining);
						}
					}
				)
			);
		});
	});

	describe('rank options (rankOptions.ts)', () => {
		it('rank options never repeat and always include every active catalog code and every preserved rank', () => {
			fc.assert(
				fc.property(
					fc.subarray([...BUILT_IN_RANK_CATALOG]),
					fc.array(rankText, { maxLength: 6 }),
					fc.array(rankText, { maxLength: 3 }),
					(rankCatalog, observedRanks, preserveRanks) => {
						const options = rankCodesForOptions({ rankCatalog, observedRanks, preserveRanks, fallbackRanks: ['SGT'] });
						expect(new Set(options).size).toBe(options.length);
						for (const entry of rankCatalog) if (entry.state === 'active') expect(options).toContain(entry.code);
						for (const rank of preserveRanks) if (rank.trim()) expect(options).toContain(rank.trim());
					}
				)
			);
		});
	});

	describe('counseling coverage (counselingCoverage.ts)', () => {
		it('PROVEN by exhaustion: for every month from 2023-01 to 2070-12 the window is twelve consecutive YYYY-MM keys ending at that month', () => {
			for (let year = 2023; year <= 2070; year++) {
				for (let month = 1; month <= 12; month++) {
					const asOf = `${year}-${String(month).padStart(2, '0')}-15`;
					const window = coverageWindow(asOf);
					const last = window[11];
					const first = window[0];
					const span = Number(last.slice(0, 4)) * 12 + Number(last.slice(5)) - Number(first.slice(0, 4)) * 12;
					if (
						window.length !== 12 ||
						last !== asOf.slice(0, 7) ||
						span - Number(first.slice(5)) !== 11 ||
						!window.every((key, i) => /^\d{4}-(0[1-9]|1[0-2])$/.test(key) && (i === 0 || key > window[i - 1]))
					) {
						expect.fail(`${asOf} -> ${window.join(',')}`);
					}
				}
			}
		});
	});
});
