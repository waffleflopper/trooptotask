import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '$lib/server/database';
import { buildGroupTree, type Group } from '$features/personnel/contracts';
import { rosterPrintRows, type RosterPrintPerson } from '$features/sign-in-rosters/rosterPrintRows';
import { prepareSignInRosterSnapshot, sanitizeFilterConfig } from '$features/sign-in-rosters/snapshot.server';
import { createSupabaseSignInRosterScanPort } from '$features/sign-in-rosters/scanProvider.server';
import type { SignInRosterFileActor } from '$features/sign-in-rosters/contracts';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const ROSTER_ID = '22222222-2222-4222-8222-222222222222';

const groupForest = fc
	.array(fc.tuple(fc.nat(9), fc.constantFrom('Alpha', 'Bravo', 'HQ', 'Alpha'), fc.nat(3)), { maxLength: 10 })
	.map((specs): Group[] =>
		specs.map(([parent, name, sortOrder], index) => ({
			id: `g${index}`,
			name,
			sortOrder,
			parentId: parent < index ? `g${parent}` : null,
			depth: 1
		}))
	);

describe('sign-in roster invariants', () => {
	it('a split or unsplit sign-in roster prints every person exactly once, numbered 1..n', () => {
		const people = (groups: Group[]) =>
			fc.array(
				fc.record({
					rank: fc.constantFrom('SGT', 'PVT'),
					lastName: fc.constantFrom('Ng', 'Ode'),
					firstName: fc.string({ maxLength: 3 }),
					group: fc.constantFrom('Alpha', 'Bravo', 'HQ', ''),
					groupId: fc.option(fc.constantFrom(...groups.map((group) => group.id), 'gone'), { nil: null })
				}),
				{ maxLength: 12 }
			);
		const scenario = groupForest.chain((groups) =>
			fc.tuple(fc.constant(groups), people(groups), fc.boolean(), fc.subarray(groups.map((group) => group.id)))
		);
		fc.assert(
			fc.property(scenario, ([groups, snapshot, separateByGroup, groupIds]) => {
				const split = separateByGroup
					? { separateByGroup: true as const, groupIds }
					: { separateByGroup: false as const };
				const rows = rosterPrintRows(snapshot as RosterPrintPerson[], split, buildGroupTree(groups), groups);
				const printed = rows.flatMap((row) => (row.kind === 'person' ? [row] : []));
				expect(printed.map((row) => row.number)).toEqual(snapshot.map((_, index) => index + 1));
				expect(printed.map((row) => `${row.rank}|${row.name}`).sort()).toEqual(
					snapshot.map((person) => `${person.rank}|${person.lastName}, ${person.firstName}`).sort()
				);
			}),
			{ numRuns: 300 }
		);
	});

	it('a roster snapshot holds each requested person exactly once, by lowercase id, and refuses case-only duplicates', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.uniqueArray(fc.uuid(), { minLength: 1, maxLength: 8 }),
				fc.boolean(),
				fc.constantFrom('rank', 'alphabetical'),
				async (ids, duplicate, sortBy) => {
					const requested = ids.map((id, index) => (index % 2 ? id.toUpperCase() : id));
					if (duplicate) requested.push(ids[0].toUpperCase());
					const ctx = {
						orgId: ORG_ID,
						scopeSet: {} as never,
						personnelLookup: {
							findPersonnelForRosterSnapshot: async (_org: string, _scope: unknown, wanted: string[]) =>
								wanted.map((id) => ({
									id,
									rank: 'SGT',
									lastName: id.slice(0, 2),
									firstName: 'A',
									groupId: null,
									groupName: null
								}))
						},
						listGroupCatalog: async () => [],
						loadRankCatalog: async () => []
					};
					const run = prepareSignInRosterSnapshot(ctx, { personnelIds: requested, sortBy });
					if (duplicate) {
						await expect(run).rejects.toMatchObject({ status: 400 });
						return;
					}
					const prepared = await run;
					expect(prepared.personnelSnapshot.map((row) => row.id).sort()).toEqual(
						ids.map((id) => id.toLowerCase()).sort()
					);
				}
			)
		);
	});

	it('sanitizeFilterConfig is idempotent and keeps no blank or repeated value', () => {
		fc.assert(
			fc.property(
				fc.oneof(
					fc.anything(),
					fc.record({
						groups: fc.array(fc.oneof(fc.string(), fc.constantFrom(' a', 'a', '', ' ', 'a '))),
						ranks: fc.array(fc.anything()),
						mos: fc.anything(),
						roles: fc.array(fc.constantFrom(' x', 'x', 'x', '\t'))
					})
				),
				(value) => {
					const once = sanitizeFilterConfig(value);
					expect(sanitizeFilterConfig(once)).toEqual(once);
					for (const list of Object.values(once ?? {})) {
						expect(new Set(list).size).toBe(list.length);
						expect(list.every((item) => item.trim() === item && item !== '')).toBe(true);
					}
				}
			)
		);
	});

	it('the roster scan port never sends the database an object name outside the roster’s own folder', async () => {
		const prefix = `${ORG_ID}/sign-in-rosters/${ROSTER_ID}/`;
		const path = fc.oneof(
			fc.string(),
			fc.string().map((tail) => `${prefix}${tail}`),
			fc.constantFrom('..', '.', '%2e%2e', 'x', '').chain((part) => fc.constant(`${prefix}${part}/scan.pdf`))
		);
		await fc.assert(
			fc.asyncProperty(path, async (expectedPath) => {
				const sent: string[] = [];
				const request = {
					rpc: async (_name: string, args: { p_expected_object_name: string }) => {
						sent.push(args.p_expected_object_name);
						return { data: [{ outcome: 'removed', retired_object_name: null }], error: null };
					}
				} as unknown as SupabaseClient;
				const port = createSupabaseSignInRosterScanPort(request, () => request);
				const actor = { orgId: ORG_ID.toUpperCase() } as SignInRosterFileActor;
				await port.remove(actor, ROSTER_ID, expectedPath).catch(() => undefined);
				for (const name of sent) {
					expect(name.startsWith(prefix) && name.length > prefix.length).toBe(true);
					expect(name.split('/').some((part) => part === '.' || part === '..')).toBe(false);
				}
			})
		);
	});
});
