import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { classifyChanges, filesReachedByDatabaseContracts } from '../ci/changes.mjs';
import {
	covering,
	fallbackOwners,
	globPattern,
	importers,
	plan,
	planChanges,
	planChecks,
	readFeatures
} from './plan.mjs';

describe('the maintained feature map', async () => {
	const features = await readFeatures();
	const tracked = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' })
		.split('\n')
		.filter(Boolean);

	it('gives every recipe an area and live covers and fallback globs', () => {
		const problems = features.flatMap((recipe) => [
			...(recipe.area ? [] : [`${recipe.name}: no area`]),
			...(recipe.covers.length ? [] : [`${recipe.name}: no covers`]),
			...[...recipe.covers, ...recipe.fallback]
				.filter(({ pattern }) => !tracked.some((file) => pattern.test(file)))
				.map(({ glob }) => `${recipe.name}: ${glob} matches no file`)
		]);
		expect(problems).toEqual([]);
	});

	it('claims every route a user can reach', () => {
		const entries = tracked.filter((file) => /^src\/routes\/.*\/?\+[^/]+$/.test(file) && !/\.test\./.test(file));
		const owned = (file: string) => covering(features, file).length || fallbackOwners(features, file).length;
		expect(entries.filter((file) => !owned(file))).toEqual([]);
	});

	it('selects saved-filter recovery from Training page sources alone', () => {
		const selected = (file: string) =>
			[...planChanges(features, [file], new Map()).reasons.keys()].map((feature) => feature.name);
		expect(selected('src/features/training/components/TrainingPageView.svelte')).toContain('shell-preferences.md');
		expect(selected('src/features/training/contexts/TrainingPageContext.svelte.ts')).toContain('shell-preferences.md');
		expect(selected('src/features/training/components/ApplicabilityChipField.svelte')).not.toContain(
			'shell-preferences.md'
		);
	});
});

describe('the checks a change calls for', () => {
	const readiness = 'src/features/training/readiness.ts';
	const barrel = 'src/features/training/index.ts';
	const invariant = 'src/features/dashboard/readiness.invariants.test.ts';
	const adapter = 'src/features/training/server/trainingPersistence.server.ts';
	const mapping = 'src/features/training/server/mapping.ts';
	const contract = 'src/features/training/server/training.contract.test.ts';
	const orphan = 'src/features/training/orphan.ts';
	const sqlInvariant = 'supabase/tests/invariants_database.sql';
	const migration = 'supabase/migrations/20990101000000_change.sql';
	const sources: Record<string, string> = {
		[readiness]: '',
		[barrel]: "export * from './readiness';",
		[invariant]: "import { ready } from '$features/training';",
		[mapping]: '',
		[adapter]: "import { map } from './mapping';",
		[contract]: "import { save } from './trainingPersistence.server';",
		[orphan]: ''
	};
	const graph = importers(Object.keys(sources), (file: string) => sources[file]);
	const docs = 'docs/architecture/DEFINITION_OF_DONE.md';
	const present = new Set([...Object.keys(sources), docs, sqlInvariant, migration]);
	const checksFor = (changed: string[], contracts: Set<string> | Error = new Set([contract, adapter, mapping])) =>
		planChecks({
			changed,
			graph,
			contracts,
			unclaimed: [],
			files: [...present],
			isFile: (file: string) => present.has(file)
		});
	const commands = (changed: string[]) => checksFor(changed).checks.map((check) => check.command);
	const mandatory = ['npm run gate', 'npm run build'];

	it('selects an invariant test that reaches the changed file only through a barrel', () => {
		const result = checksFor([readiness]);
		expect(result.checks).toContainEqual({
			command: `npx vitest run '${invariant}'`,
			because: [expect.stringContaining(readiness)],
			tests: [invariant]
		});
		expect(result.manual).toEqual([]);
	});

	it('advises the contract suite for a transitive persistence dependency', () => {
		const result = checksFor([mapping]);
		expect(result.database).toBe(true);
		expect(result.checks.find((check) => check.command === 'npm run test:db')?.tests).toEqual([contract]);
		expect(commands([mapping])).not.toContain('python3 scripts/ci/database.py');
	});

	it('advises only the full database run when a migration joins a contract dependency', () => {
		const result = checksFor([mapping, migration]);
		expect(result.database).toBe(true);
		expect(result.checks.map((check) => check.command)).toEqual([...mandatory, 'python3 scripts/ci/database.py']);
		expect(result.checks.at(-1)?.tests).toEqual([sqlInvariant]);
	});

	it('keeps gate and build as the only checks for a docs-only change', () => {
		expect(checksFor([docs])).toMatchObject({ database: false, manual: [] });
		expect(commands([docs])).toEqual(mandatory);
	});

	it('says that a source file without an invariant link is not thereby covered', () => {
		expect(checksFor([orphan]).manual).toEqual([expect.stringContaining(`${orphan}`)]);
	});

	it('flags a deleted invariant test instead of putting it in a runnable command', () => {
		const deleted = 'src/features/training/gone.invariants.test.ts';
		const result = checksFor([deleted]);
		expect(result.checks.map((check) => check.command)).toEqual(mandatory);
		expect(result.manual).toEqual([expect.stringContaining(deleted)]);
	});

	it('reports database selection as unknown when contract imports cannot be traced', () => {
		const result = checksFor([mapping], new Error('Cannot resolve ./gone'));
		expect(result.database).toBeNull();
		expect(result.manual).toContainEqual(expect.stringContaining('Cannot resolve ./gone'));
	});

	it('matches PR CI database selection for the same files', () => {
		const contracts = filesReachedByDatabaseContracts(process.cwd());
		const tracked = 'src/features/calendar/calendarPersistenceMapping.server.ts';
		for (const changed of [[tracked], [migration], ['package.json'], ['README.md'], ['nope/unknown.cfg']])
			expect(checksFor(changed, contracts).database, changed[0]).toBe(
				classifyChanges(changed, false, contracts).database
			);
	});

	it('selects no journey through a test file, even one a recipe glob matches', () => {
		const features = [
			{
				name: 'tests.md',
				title: 'Tests',
				area: 'training',
				covers: [{ glob: invariant, pattern: globPattern(invariant) }],
				fallback: []
			}
		];
		expect(planChanges(features, [readiness], graph).reasons.size).toBe(0);
	});

	it('does not claim invariant or database advice when only an area was named', async () => {
		const result = await plan(['shell-preferences.md']);
		expect(result.recipes).toMatchObject([
			{ scenarios: { 'deleted-selection': expect.any(Number) }, roles: { trainingSwitch: expect.any(Number) } }
		]);
		expect(result).toMatchObject({ status: 'PASS', database: null });
		expect(result.checks?.map((check) => check.command)).toEqual(mandatory);
		expect(result.manual).toContainEqual(expect.stringContaining('Only areas or recipes were named'));
	});
});
