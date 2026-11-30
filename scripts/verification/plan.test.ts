import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { claimants, globPattern, importers, parseFeature, planChanges, readFeatures, selectAreas } from './plan.mjs';

const list = (key: string, globs: string[]) =>
	globs.length ? `${key}:\n${globs.map((glob) => `  - ${glob}`).join('\n')}\n` : '';
const feature = (name: string, area: string, covers: string[], fallback: string[] = []) =>
	parseFeature(name, `---\narea: ${area}\n${list('covers', covers)}${list('fallback', fallback)}---\n# ${name}\n`);
const names = (features: { name: string }[]) => features.map(({ name }) => name).sort();

describe('covers globs', () => {
	it('keeps route brackets literal and limits a single star to one segment', () => {
		const route = globPattern('src/routes/org/[orgId]/calendar/*.svelte');
		expect(route.test('src/routes/org/[orgId]/calendar/+page.svelte')).toBe(true);
		expect(route.test('src/routes/org/o/calendar/+page.svelte')).toBe(false);
		expect(route.test('src/routes/org/[orgId]/calendar/bulk/+page.svelte')).toBe(false);
		expect(globPattern('src/features/calendar/**').test('src/features/calendar/import/lane.ts')).toBe(true);
		expect(globPattern('src/**/Bulk*.svelte').test('src/Bulk.svelte')).toBe(true);
	});

	it('selects every recipe that covers a file and a fallback owner only for files nobody covers', () => {
		const umbrella = feature(
			'calendar-navigation.md',
			'calendar',
			['src/features/calendar/Calendar.svelte'],
			['src/features/calendar/**']
		);
		const bulk = feature('bulk-status.md', 'calendar', ['src/features/calendar/components/Bulk*.svelte']);
		const roster = feature('find-personnel.md', 'personnel', ['src/features/calendar/**']);
		const features = [umbrella, bulk, roster];
		expect(names(claimants(features, 'src/features/calendar/components/BulkBar.svelte'))).toEqual([
			'bulk-status.md',
			'find-personnel.md'
		]);
		expect(names(claimants([umbrella, bulk], 'src/features/calendar/components/BulkBar.svelte'))).toEqual([
			'bulk-status.md'
		]);
		expect(names(claimants([umbrella, bulk], 'src/features/calendar/dayStatuses.ts'))).toEqual([
			'calendar-navigation.md'
		]);
	});
});

describe('planning a change', () => {
	const features = [
		feature('bulk-status.md', 'calendar', ['src/features/calendar/bulk/**']),
		feature('shared-ui.md', 'shared-ui', ['src/lib/components/patterns/**'])
	];
	const sources: Record<string, string> = {
		'src/features/calendar/bulk/BulkBar.svelte': "import { format } from '$lib/utils/dates';",
		'src/lib/utils/dates.ts': "export { local } from './zones';",
		'src/lib/utils/zones.ts': '',
		'src/lib/utils/unused.ts': ''
	};

	it('selects claiming recipes, follows imports to a claimed file, and separates the rest', async () => {
		const graph = await importers(Object.keys(sources), async (file: string) => sources[file]);
		const result = planChanges(
			features,
			[
				'src/features/calendar/bulk/BulkBar.svelte',
				'src/lib/utils/zones.ts',
				'src/lib/utils/unused.ts',
				'src/features/calendar/bulk/BulkBar.test.ts',
				'docs/ci.md',
				'supabase/migrations/20260101_new.sql'
			],
			graph
		);
		expect(Object.fromEntries([...result.reasons].map(([recipe, because]) => [recipe.name, because]))).toEqual({
			'bulk-status.md': [
				'src/features/calendar/bulk/BulkBar.svelte',
				'src/lib/utils/zones.ts via src/features/calendar/bulk/BulkBar.svelte'
			]
		});
		expect(result.notUserFacing).toEqual(['src/features/calendar/bulk/BulkBar.test.ts', 'docs/ci.md']);
		expect(result.unclaimed).toEqual(['src/lib/utils/unused.ts', 'supabase/migrations/20260101_new.sql']);
	});

	it('selects a named area, recipe or recipe prefix and reports unknown names', () => {
		const all = [...features, feature('calendar-access.md', 'calendar', ['src/x'])];
		expect(names(selectAreas(all, ['calendar']).chosen)).toEqual(['bulk-status.md', 'calendar-access.md']);
		expect(names(selectAreas(all, ['shared-ui.md']).chosen)).toEqual(['shared-ui.md']);
		expect(selectAreas(all, ['payroll']).unknown).toEqual(['payroll']);
	});
});

describe('the maintained feature map', async () => {
	const features = await readFeatures();
	const tracked = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' })
		.split('\n')
		.filter(Boolean);

	it('gives every recipe an area and live covers globs', () => {
		const problems = features.flatMap((recipe) => [
			...(recipe.area ? [] : [`${recipe.name}: no area`]),
			...(recipe.covers.length ? [] : [`${recipe.name}: no covers`]),
			...recipe.covers
				.filter(({ pattern }) => !tracked.some((file) => pattern.test(file)))
				.map(({ glob }) => `${recipe.name}: ${glob} matches no file`)
		]);
		expect(problems).toEqual([]);
	});

	it('claims every route a user can reach', () => {
		const entries = tracked.filter((file) => /^src\/routes\/.*\/?\+[^/]+$/.test(file) && !/\.test\./.test(file));
		expect(entries.filter((file) => !claimants(features, file).length)).toEqual([]);
	});
});
