import { describe, expect, it } from 'vitest';
import { buildImportGraph } from './module-imports';

function inspect(path: string, content: string, available: string[]) {
	return buildImportGraph([{ path, content }], (candidate: string) => available.includes(candidate));
}

describe('module import inventory', () => {
	it('resolves both Svelte scripts, markup imports, aliases and TypeScript-backed .js paths', () => {
		const graph = inspect(
			'src/features/calendar/View.svelte',
			`<script context="module" lang="ts">
				export { Person } from '$features/personnel';
			</script>
			<script lang="ts">
				import { cn } from '$lib/utils.js';
				const store = import('./store.svelte');
			</script>
			{#await import('$features/personnel/Person.svelte') then Person}{/await}`,
			[
				'src/features/personnel/index.ts',
				'src/features/personnel/Person.svelte',
				'src/lib/utils.ts',
				'src/features/calendar/store.svelte.ts'
			]
		);
		expect(graph.failures).toEqual([]);
		expect(graph.edges.map(({ kind, to }) => [kind, to])).toEqual([
			['export', 'src/features/personnel/index.ts'],
			['import', 'src/lib/utils.ts'],
			['dynamic', 'src/features/calendar/store.svelte.ts'],
			['dynamic', 'src/features/personnel/Person.svelte']
		]);
	});

	it('fails closed for unresolved local and opaque production imports', () => {
		const graph = inspect(
			'src/features/calendar/index.ts',
			`import './missing';
				void import(target);
				import '$app/navigation';
				import 'svelte';`,
			[]
		);
		expect(graph.failures.map(({ message }) => message)).toEqual([
			expect.stringContaining('Opaque dynamic'),
			'Unresolved local import: ./missing'
		]);
		expect(graph.edges.map(({ classification }) => classification)).toEqual(['unresolved', 'virtual', 'external']);
	});

	it.each([
		['src/features/alpha/index.ts', `export const modules = import.meta.glob('../beta/private.ts', { eager: true });`],
		[
			'src/features/alpha/View.svelte',
			`<script lang="ts">const modules = import.meta.glob('../beta/private.ts', { eager: true });</script>`
		],
		['src/features/alpha/View.svelte', `{#each Object.keys(import.meta.glob('../beta/*.ts')) as name}{name}{/each}`]
	])('rejects unsupported glob imports in %s', (file, content) => {
		const graph = inspect(file, content, ['src/features/beta/private.ts']);
		expect(graph.failures).toEqual([{ file, message: expect.stringContaining('Unsupported import.meta.glob') }]);
	});
});
