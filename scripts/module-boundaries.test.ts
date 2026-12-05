import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkModuleBoundaries, type Manifest } from './module-boundaries';
import { buildImportGraph } from './module-imports';

function fixture(
	sources: { path: string; content: string }[],
	dependencies: Record<string, string[]> = { alpha: ['beta'], beta: [] },
	resolvableFiles: string[] = []
) {
	const paths = sources.map((source) => source.path);
	const graph = buildImportGraph(
		sources,
		(candidate) => paths.includes(candidate) || resolvableFiles.includes(candidate)
	);
	const manifest: Manifest = {
		owners: {
			alpha: { roots: ['src/features/alpha/'] },
			beta: { roots: ['src/features/beta/'] }
		},
		dependencies,
		publicRoots: {},
		publicFiles: {
			alpha: ['src/features/alpha/index.ts'],
			beta: ['src/features/beta/index.ts']
		}
	};
	return { graph: { sourcePaths: paths, ...graph }, manifest };
}

describe('module boundary declaration', () => {
	it('accepts declared public imports through aliases and local private imports', () => {
		const { graph, manifest } = fixture([
			{
				path: 'src/features/alpha/index.ts',
				content: "import type { B } from '$features/beta'; export { own } from './private';"
			},
			{ path: 'src/features/alpha/private.ts', content: 'export const own = true;' },
			{ path: 'src/features/beta/index.ts', content: 'export type B = string;' }
		]);
		expect(checkModuleBoundaries(graph, manifest)).toEqual([]);
	});

	it.each([
		['consumer.ts', false],
		['consumer.test.ts', true],
		['consumer.test-support.ts', true]
	])('keeps test support unavailable to production imports (%s)', (fileName, isTest) => {
		const { graph, manifest } = fixture(
			[
				{
					path: `src/features/alpha/${fileName}`,
					content: "import { fake } from '$features/beta/fixture.test-support';"
				},
				{ path: 'src/features/beta/fixture.test-support.ts', content: 'export const fake = {};' },
				{ path: 'src/features/alpha/index.ts', content: 'export {};' },
				{ path: 'src/features/beta/index.ts', content: 'export {};' }
			],
			{ alpha: [], beta: [] }
		);
		const violations = checkModuleBoundaries(graph, manifest);
		if (isTest) expect(violations).toEqual([]);
		else expect(violations).toMatchObject([{ kind: 'test-support', file: `src/features/alpha/${fileName}` }]);
	});

	it.each([
		['$features/beta/provider.test-support.server', 'src/features/beta/provider.test-support.server.ts'],
		['$features/beta/test-support/rows', 'src/features/beta/test-support/rows.ts']
	])('recognises %s as test support by its name alone', (specifier, target) => {
		const { graph, manifest } = fixture(
			[
				{ path: 'src/features/alpha/index.ts', content: `import { fake } from '${specifier}';` },
				{ path: target, content: 'export const fake = {};' },
				{ path: 'src/features/beta/index.ts', content: 'export {};' }
			],
			{ alpha: ['beta'], beta: [] }
		);
		expect(checkModuleBoundaries(graph, manifest).filter((issue) => issue.kind === 'test-support')).toMatchObject([
			{
				file: 'src/features/alpha/index.ts',
				message: `Production source imports test code: ${specifier} (${target})`
			}
		]);
	});

	it('enforces public and declared ownership for root-relative imports', () => {
		const sources = [
			{ path: 'src/features/alpha/index.ts', content: "export { value } from '/src/features/beta/index.ts';" },
			{ path: 'src/features/beta/index.ts', content: 'export const value = true;' },
			{ path: 'src/features/beta/private.ts', content: 'export const value = true;' }
		];
		const allowed = fixture(sources);
		expect(checkModuleBoundaries(allowed.graph, allowed.manifest)).toEqual([]);
		sources[0].content = "export { value } from '/src/features/beta/private.ts';";
		const denied = fixture(sources, { alpha: [], beta: [] });
		expect(checkModuleBoundaries(denied.graph, denied.manifest).map((issue) => issue.kind)).toEqual([
			'private',
			'undeclared'
		]);
	});

	it('rejects a browser import chain into a feature server file without recognized placement', () => {
		const { graph, manifest } = fixture([
			{
				path: 'src/features/alpha/Panel.svelte',
				content: '<script lang="ts">import { value } from "./index";</script>{value}'
			},
			{ path: 'src/features/alpha/index.ts', content: "export { value } from './server/data';" },
			{ path: 'src/features/alpha/server/data.ts', content: 'export const value = true;' }
		]);
		const kinds = checkModuleBoundaries(graph, manifest).map((issue) => issue.kind);
		expect(kinds).toContain('web-privilege');
		expect(kinds).toContain('server-placement');
	});

	it('rejects transitive server-only and private-env imports from a web entry', () => {
		const { graph, manifest } = fixture([
			{ path: 'src/features/alpha/index.ts', content: "export { value } from './bridge';" },
			{ path: 'src/features/alpha/bridge.ts', content: "export { value } from './data.server';" },
			{
				path: 'src/features/alpha/data.server.ts',
				content: "import { SECRET } from '$env/static/private'; export const value = SECRET;"
			}
		]);
		const issues = checkModuleBoundaries(graph, manifest).filter((issue) => issue.kind === 'web-privilege');
		expect(issues.some((issue) => issue.message.includes('data.server.ts'))).toBe(true);
	});

	it('rejects portable imports of Svelte, providers and DOM globals through barrels', () => {
		const { graph, manifest } = fixture([
			{ path: 'src/features/alpha/contracts.ts', content: "export { value } from './plain';" },
			{
				path: 'src/features/alpha/plain.ts',
				content:
					"import type { User } from '@supabase/supabase-js'; import { tick } from 'svelte'; export const value = window.location.href;"
			}
		]);
		const kinds = checkModuleBoundaries(graph, manifest).map((issue) => issue.kind);
		expect(kinds).toContain('portable-leak');
		expect(kinds).toContain('portable-global');
	});

	it.each([
		["import { page } from '$app/state'; export type Note = typeof page;", '$app/state'],
		["import { readFileSync } from 'node:fs'; export const note = readFileSync;", 'node:fs']
	])('rejects a portable contract that imports %s', (content, specifier) => {
		const { graph, manifest } = fixture([
			{ path: 'src/features/alpha/contracts.ts', content },
			{ path: 'src/features/beta/index.ts', content: 'export type Empty = never;' }
		]);
		expect(
			checkModuleBoundaries(graph, manifest).some(
				(issue) => issue.kind === 'portable-leak' && issue.message.includes(specifier)
			)
		).toBe(true);
	});

	it.each([
		['./style.css', 'src/features/alpha/style.css'],
		['svelte', undefined]
	])('keeps %s available to web code but out of portable contracts', (specifier, target) => {
		const resolvableFiles = target ? [target] : [];
		const sources = [
			{ path: 'src/features/alpha/index.ts', content: "export * from './helper';" },
			{ path: 'src/features/alpha/helper.ts', content: `import '${specifier}'; export const value = 1;` },
			{ path: 'src/features/beta/index.ts', content: '' }
		];
		const web = fixture(sources, undefined, resolvableFiles);
		expect(checkModuleBoundaries(web.graph, web.manifest)).toEqual([]);
		const portable = fixture(
			[...sources, { path: 'src/features/alpha/contracts.ts', content: "export * from './helper';" }],
			undefined,
			resolvableFiles
		);
		expect(checkModuleBoundaries(portable.graph, portable.manifest)).toEqual([
			{
				kind: 'portable-leak',
				file: 'src/features/alpha/helper.ts',
				message: `${specifier}${target ? ` (${target})` : ''} reached from src/features/alpha/contracts.ts`
			}
		]);
	});

	it.each(['zod'])('accepts neutral external dependency %s in a consumed portable contract', (specifier) => {
		const { graph, manifest } = fixture([
			{ path: 'src/features/alpha/index.ts', content: "export * from './contracts';" },
			{ path: 'src/features/alpha/contracts.ts', content: `export * from '${specifier}';` },
			{ path: 'src/features/beta/index.ts', content: '' }
		]);
		expect(checkModuleBoundaries(graph, manifest)).toEqual([]);
	});

	it('treats every SvelteKit .server. basename as server-only', () => {
		const { graph, manifest } = fixture([
			{ path: 'src/features/alpha/index.ts', content: "import { value } from './data.server.test.ts';" },
			{ path: 'src/features/alpha/data.server.test.ts', content: 'export const value = true;' },
			{ path: 'src/features/beta/index.ts', content: '' }
		]);
		expect(checkModuleBoundaries(graph, manifest).filter((issue) => issue.kind === 'web-privilege')).toEqual([
			{
				kind: 'web-privilege',
				file: 'src/features/alpha/index.ts',
				message:
					'./data.server.test.ts (src/features/alpha/data.server.test.ts) reached from src/features/alpha/index.ts'
			}
		]);
	});

	it.each(['src/hooks.ts'])('rejects server-only imports from universal %s', (entry) => {
		const { graph, manifest } = fixture([
			{ path: entry, content: "import { SECRET } from '$env/static/private'; export const value = SECRET;" },
			{ path: 'src/features/beta/index.ts', content: '' }
		]);
		expect(checkModuleBoundaries(graph, manifest).filter((issue) => issue.kind === 'web-privilege')).toEqual([
			{
				kind: 'web-privilege',
				file: entry,
				message: `$env/static/private reached from ${entry}`
			}
		]);
	});

	it('rejects a portable contract that reaches browser globals through globalThis', () => {
		const { graph, manifest } = fixture([
			{ path: 'src/features/alpha/contracts.ts', content: 'export const value = globalThis.window.localStorage;' },
			{ path: 'src/features/beta/index.ts', content: 'export type Empty = never;' }
		]);
		expect(checkModuleBoundaries(graph, manifest).some((issue) => issue.kind === 'portable-global')).toBe(true);
	});

	it('checks a root route load as browser code and rejects its transitive server import', () => {
		const sources = [
			{ path: 'src/routes/+page.ts', content: "export { value } from '$features/alpha/index';" },
			{ path: 'src/features/alpha/index.ts', content: "export { value } from './value.server';" },
			{ path: 'src/features/alpha/value.server.ts', content: 'export const value = true;' }
		];
		const graph = buildImportGraph(sources, (candidate) => sources.some((source) => source.path === candidate));
		const { manifest } = fixture(sources);
		manifest.owners.delivery = { roots: ['src/routes/'] };
		manifest.dependencies.delivery = ['alpha'];
		expect(
			checkModuleBoundaries({ sourcePaths: sources.map((source) => source.path), ...graph }, manifest).some(
				(issue) => issue.kind === 'web-privilege' && issue.message.includes('src/routes/+page.ts')
			)
		).toBe(true);
	});

	it.each(['export type Input = HTMLInputElement;', 'export const observer = new MutationObserver(() => {});'])(
		'rejects actual DOM dependencies in a consumed portable contract: %s',
		(content) => {
			const { graph, manifest } = fixture([
				{ path: 'src/features/alpha/index.ts', content: "export * from './contracts';" },
				{ path: 'src/features/alpha/contracts.ts', content },
				{ path: 'src/features/beta/index.ts', content: '' }
			]);
			expect(checkModuleBoundaries(graph, manifest).some((issue) => issue.kind === 'portable-global')).toBe(true);
		}
	);

	it('accepts portable DTO fields, local bindings and neutral language types', () => {
		const { graph, manifest } = fixture([
			{ path: 'src/features/alpha/index.ts', content: "export * from './contracts';" },
			{
				path: 'src/features/alpha/contracts.ts',
				content: `export type Appointment = { location: string; history: string[] };
					export function select(window: number) { return { window }; }
					export const names = ({ location: history }: Appointment) => history;
					export const lookup = new Map<string, Readonly<Appointment>>();
					export const absent = undefined;
					export const alsoAbsent = globalThis.undefined;
					export function count() { return arguments.length; }
					export type Tuple = [name: string, count: number];
					export const kinds = ['a', 'b'] as const;`
			},
			{ path: 'src/features/beta/index.ts', content: '' }
		]);
		expect(checkModuleBoundaries(graph, manifest)).toEqual([]);
	});

	it('keeps public routes outside privileged provider dependencies', () => {
		const sources = [
			{ path: 'src/routes/+page.server.ts', content: "import { client } from '$lib/server/supabase';" },
			{ path: 'src/lib/server/supabase.ts', content: 'export const client = true;' }
		];
		const graph = buildImportGraph(sources, (candidate) => sources.some((source) => source.path === candidate));
		const manifest = JSON.parse(readFileSync('scripts/module-boundaries.json', 'utf8')) as Manifest;
		expect(
			checkModuleBoundaries({ sourcePaths: sources.map((source) => source.path), ...graph }, manifest)
				.filter((issue) => issue.kind === 'undeclared')
				.map((issue) => issue.message)
		).toEqual(['public-web → provider: $lib/server/supabase (src/lib/server/supabase.ts)']);
	});

	it('lets features compose patterns over primitives and rejects the reverse directions', () => {
		const manifest = JSON.parse(readFileSync('scripts/module-boundaries.json', 'utf8')) as Manifest;
		const check = (sources: { path: string; content: string }[]) => {
			const graph = buildImportGraph(sources, (candidate) => sources.some((source) => source.path === candidate));
			return checkModuleBoundaries({ sourcePaths: sources.map((source) => source.path), ...graph }, manifest)
				.filter((issue) => issue.kind === 'undeclared')
				.map((issue) => issue.message);
		};
		const primitive = { path: 'src/lib/components/ui/button/index.ts', content: 'export const Button = true;' };
		const pattern = {
			path: 'src/lib/components/patterns/page-shell/index.ts',
			content: "export { Button } from '$lib/components/ui/button';"
		};
		const feature = { path: 'src/features/training/index.ts', content: 'export const training = true;' };

		expect(
			check([
				primitive,
				pattern,
				feature,
				{
					path: 'src/features/training/components/Page.svelte',
					content: "<script>import * as PageShell from '$lib/components/patterns/page-shell';</script>"
				}
			])
		).toEqual([]);

		expect(
			check([
				pattern,
				feature,
				{
					path: 'src/lib/components/ui/button/index.ts',
					content: "export * from '$lib/components/patterns/page-shell';"
				},
				{
					path: 'src/lib/components/patterns/report-chart/index.ts',
					content: "export { training } from '$features/training';"
				}
			])
		).toEqual([
			'web-patterns → training: $features/training (src/features/training/index.ts)',
			'web-ui → web-patterns: $lib/components/patterns/page-shell (src/lib/components/patterns/page-shell/index.ts)'
		]);
	});

	it('rejects cycles in the declaration and real import graph', () => {
		const { graph, manifest } = fixture(
			[
				{ path: 'src/features/alpha/index.ts', content: "export { b } from '$features/beta';" },
				{ path: 'src/features/beta/index.ts', content: "export { a } from '$features/alpha';" }
			],
			{ alpha: ['beta'], beta: ['alpha'] }
		);
		const kinds = checkModuleBoundaries(graph, manifest).map((issue) => issue.kind);
		expect(kinds).toContain('declared-cycle');
		expect(kinds).toContain('current-cycle');
	});

	it('reports duplicate or missing ownership', () => {
		const { graph, manifest } = fixture([
			{ path: 'src/features/alpha/index.ts', content: '' },
			{ path: 'src/unowned.ts', content: '' }
		]);
		manifest.owners.beta.roots.push('src/features/alpha/');
		const violations = checkModuleBoundaries(graph, manifest);
		expect(violations.filter((issue) => issue.kind === 'ownership').map((issue) => issue.message)).toEqual([
			'Duplicate owners: alpha, beta',
			'Missing owner'
		]);
	});

	it('gives a file to the owner of its most specific root', () => {
		const { graph, manifest } = fixture(
			[
				{ path: 'src/features/alpha/index.ts', content: "import './nested/deep/file'; import './single';" },
				{ path: 'src/features/alpha/nested/deep/file.ts', content: '' },
				{ path: 'src/features/alpha/single.ts', content: '' },
				{ path: 'src/features/beta/index.ts', content: '' }
			],
			{ alpha: [], beta: [] }
		);
		manifest.owners.beta.roots.push('src/features/alpha/nested/', 'src/features/alpha/single.ts');
		expect(
			checkModuleBoundaries(graph, manifest)
				.filter((issue) => issue.kind === 'undeclared')
				.map((issue) => issue.message)
		).toEqual([
			'alpha → beta: ./nested/deep/file (src/features/alpha/nested/deep/file.ts)',
			'alpha → beta: ./single (src/features/alpha/single.ts)'
		]);
	});

	it.each([
		['src/routes/about/test-support/+page.server.ts', ['src/routes/about/test-support/+page.server.ts']],
		['src/features/alpha/test-support/+fixture.ts', []]
	])('treats %s as test support only outside SvelteKit routes', (importer, rejected) => {
		const { graph, manifest } = fixture(
			[
				{ path: importer, content: "import { fake } from '$features/beta/fixture.test-support';" },
				{ path: 'src/features/beta/fixture.test-support.ts', content: 'export const fake = {};' },
				{ path: 'src/features/alpha/index.ts', content: '' },
				{ path: 'src/features/beta/index.ts', content: '' }
			],
			{ alpha: [], beta: [] }
		);
		manifest.owners.alpha.roots.push('src/routes/');
		expect(
			checkModuleBoundaries(graph, manifest)
				.filter((issue) => issue.kind === 'test-support')
				.map((issue) => issue.file)
		).toEqual(rejected);
	});

	it('rejects a production import of a test in the same owner', () => {
		const { graph, manifest } = fixture([
			{ path: 'src/features/alpha/index.ts', content: "import { cases } from './dates.test';" },
			{ path: 'src/features/alpha/dates.test.ts', content: 'export const cases = [];' },
			{ path: 'src/features/beta/index.ts', content: '' }
		]);
		expect(checkModuleBoundaries(graph, manifest)).toMatchObject([
			{
				kind: 'test-support',
				file: 'src/features/alpha/index.ts',
				message: 'Production source imports test code: ./dates.test (src/features/alpha/dates.test.ts)'
			}
		]);
	});
});
