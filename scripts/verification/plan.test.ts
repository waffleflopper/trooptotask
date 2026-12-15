import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { covering, fallbackOwners, planChanges, readFeatures } from './plan.mjs';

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
