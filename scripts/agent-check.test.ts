import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
	callerFindings,
	changedExports,
	exportedApi,
	importerLookup,
	outcome,
	parseDiff,
	symlinkedModules
} from './agent-check.mjs';
import * as planner from './verification/plan.mjs';

describe('parseDiff', () => {
	it('reads changed lines without mistaking changed content for file headers', () => {
		const diff = [
			'diff --git a/supabase/notes.sql b/supabase/notes.sql',
			'index 1111111..2222222 100644',
			'--- a/supabase/notes.sql',
			'+++ b/supabase/notes.sql',
			'@@ -3 +2,0 @@',
			'--- a removed SQL comment',
			'@@ -9,0 +9,2 @@',
			'+++ counter;',
			'+select 1;',
			'diff --git a/src/lib/with space.ts b/src/lib/with space.ts',
			'--- a/src/lib/with space.ts\t',
			'+++ b/src/lib/with space.ts\t',
			'@@ -1 +1 @@',
			'-export function total(a: number) {',
			'+export function total(a: number, b = 0) {',
			'diff --git "a/src/lib/say \\"hi\\".ts" "b/src/lib/say \\"hi\\".ts"',
			'--- "a/src/lib/say \\"hi\\".ts"',
			'+++ "b/src/lib/say \\"hi\\".ts"',
			'@@ -4 +4 @@',
			'-a',
			'+b'
		].join('\n');

		const files = parseDiff(diff);

		expect([...files.keys()]).toEqual(['supabase/notes.sql', 'src/lib/with space.ts', 'src/lib/say "hi".ts']);
		expect([...files.get('supabase/notes.sql')!]).toEqual([9, 10]);
		expect([...files.get('src/lib/with space.ts')!]).toEqual([1]);
		expect([...files.get('src/lib/say "hi".ts')!]).toEqual([4]);
	});
});

describe('exportedApi', () => {
	const changed = (file: string, before: string, after: string) =>
		changedExports(exportedApi(ts, file, before), exportedApi(ts, file, after));

	it('reports a changed member of an exported interface', () => {
		const before = 'export interface Range {\n\tstart: string;\n\tend: string;\n}\n';
		expect(changed('range.ts', before, before.replace('start: string', 'start: Date'))).toEqual(['Range']);
	});

	it('ignores changes callers cannot see', () => {
		const before = [
			'// Adds the two values.',
			'export function total(a: number, b: number): number {',
			'\treturn a + b;',
			'}',
			'export const double = (n: number): number => n * 2;',
			'function helper() {}'
		].join('\n');
		const after = [
			'/** Adds both values. */',
			'export function total(a: number, b: number): number {',
			'\tconst sum = a + b;',
			'\treturn sum;',
			'}',
			'export const double = (n: number): number => n + n;',
			'function helper() { return 1; }'
		].join('\n');
		expect(changed('total.ts', before, after)).toEqual([]);
	});

	it('reports a changed signature, a locally exported declaration and a removed export', () => {
		const before =
			'export function total(a: number) {}\nconst limit = 5;\nexport { limit };\nexport type Gone = string;';
		const after = 'export function total(a: number, b = 0) {}\nconst limit = 6;\nexport { limit };';
		expect(changed('total.ts', before, after)).toEqual(['Gone', 'limit', 'total']);
	});

	it('compares every overload and declaration that shares a name', () => {
		const before =
			'export function read(id: string): Row;\nexport function read(id: number): Row;\nexport function read(id: unknown) {}';
		expect(changed('read.ts', before, before.replace('(id: string): Row', '(id: string): Readonly<Row>'))).toEqual([
			'read'
		]);
	});

	it('keeps literal text exact and ignores layout and comments in export lists', () => {
		expect(changed('literal.ts', "export type Separator = 'a  b';", "export type Separator = 'a b';")).toEqual([
			'Separator'
		]);
		expect(
			changed('literal.ts', 'export type Path = `a ${string}  b`;', 'export type Path = `a ${string} b`;')
		).toEqual(['Path']);
		expect(changed('literal.ts', 'export const pattern = /a  b/;', 'export const pattern = /a b/;')).toEqual([
			'pattern'
		]);
		expect(
			changed(
				'index.ts',
				"export { a, b } from './parts';",
				"export {\n\ta, // The first part.\n\tb\n} from './parts';"
			)
		).toEqual([]);
		expect(
			changed('index.ts', 'const a = 1;\nexport { a };', 'const a = 1;\nexport { a /* The only one. */ };')
		).toEqual([]);
		expect(changed('index.ts', "export { a } from './parts';", "export { a, b } from './parts';")).toEqual([
			"exports from './parts'"
		]);
	});

	it('reports a body change when the return type is inferred', () => {
		expect(
			changed('value.ts', "export function value() { return '1'; }", 'export function value() { return 1; }')
		).toEqual(['value']);
		expect(changed('value.ts', 'export const value = () => 1;', 'export const value = () => 2;')).toEqual(['value']);
		expect(
			changed(
				'value.ts',
				'export class Box {\n\tread() { return 1; }\n}',
				'export class Box {\n\tread() { return "1"; }\n}'
			)
		).toEqual(['Box']);
	});

	it('stays silent about a body edit when the return type is declared, and about a constructor or a setter', () => {
		expect(
			changed(
				'value.ts',
				"export function value(): string { return '1'; }",
				'export function value(): string { return `${1}`; }'
			)
		).toEqual([]);
		expect(
			changed(
				'value.ts',
				'export class Box {\n\tconstructor() { this.a = 1; }\n\tset a(v: number) { this.n = v; }\n}',
				'export class Box {\n\tconstructor() { this.a = 2; }\n\tset a(v: number) { this.n = v + 1; }\n}'
			)
		).toEqual([]);
	});

	it('still ignores layout and comments in an inferred body', () => {
		expect(
			changed(
				'value.ts',
				'export function value() { return 1; }',
				'export function value() {\n\t// One.\n\treturn 1;\n}'
			)
		).toEqual([]);
	});

	it('reports changed Svelte props', () => {
		const before =
			'<script lang="ts">\n\tinterface Props {\n\t\tlabel: string;\n\t}\n\tlet { label }: Props = $props();\n</script>\n<p>{label}</p>';
		expect(changed('Note.svelte', before, before.replace('<p>', '<p class="note">'))).toEqual([]);
		expect(
			changed('Note.svelte', before, before.replace('label: string;', 'label: string;\n\t\tcount?: number;'))
		).toEqual(['props Props']);
	});
});

describe('outcome', () => {
	const check = (status: string, severity?: string) => ({
		status,
		findings: severity ? [{ severity }] : []
	});

	it('never reports a pass when a check could not run', () => {
		expect(outcome([check('pass'), check('advisory', 'advisory'), check('unavailable')])).toEqual({
			status: 'blocked',
			exit: 2
		});
		expect(outcome([check('fail', 'error'), check('unavailable')])).toEqual({ status: 'fail', exit: 1 });
		expect(outcome([check('advisory', 'advisory')])).toEqual({ status: 'advisory', exit: 0 });
	});
});

describe('callers', () => {
	const files: Record<string, string> = {
		'src/lib/stores/core/createStore.svelte.ts': 'export function createStore() {}',
		'src/lib/stores/core/index.ts':
			"export class Marker {}\n// Callers import from here\nexport * from './createStore.svelte';\nexport { other } from './other';",
		'src/lib/stores/core/other.ts': 'export const other = 1;',
		'src/lib/stores/index.ts': "export * from './core';",
		'src/lib/stores/loop.ts':
			"export * from '$lib/stores/index';\nimport { createStore } from './core/createStore.svelte';",
		'src/lib/services/a.ts': "import { createStore } from '$lib/stores/core/createStore.svelte';",
		'src/lib/services/b.ts': "import { createStore } from '$lib/stores/core';",
		'src/routes/page/+page.svelte': '<script lang="ts">\n\timport { createStore } from "$lib/stores";\n</script>',
		'src/lib/services/unrelated.ts': "import { other } from '$lib/stores/core/other';"
	};
	const read = (file: string) => files[file] ?? '';
	const sources = Object.keys(files);
	const leaf = 'src/lib/stores/core/createStore.svelte.ts';

	it('lists a leaf, the barrel it sits behind, the importers of that barrel and a page', () => {
		const found = importerLookup(planner, sources, [], read)(leaf);
		expect(found.direct).toEqual(['src/lib/services/a.ts', 'src/lib/stores/core/index.ts', 'src/lib/stores/loop.ts']);
		expect(found.through).toEqual(['src/lib/services/b.ts', 'src/lib/stores/index.ts', 'src/routes/page/+page.svelte']);
	});

	it('follows a re-export even when its barrel also imports the leaf directly', () => {
		const page = 'src/routes/other/+page.svelte';
		const lookup = importerLookup(planner, [...sources, page], [], (file: string) =>
			file === page ? "import { createStore } from '$lib/stores/loop';" : read(file)
		);
		expect(lookup(leaf).through).toContain(page);
	});

	it('ends on a cycle and never lists the file itself', () => {
		const cyclic: Record<string, string> = {
			'src/a.ts': "export * from './b';\nexport const a = 1;",
			'src/b.ts': "export * from './a';\nexport const b = 1;",
			'src/user.ts': "import { a } from './a';"
		};
		const found = importerLookup(planner, Object.keys(cyclic), [], (file: string) => cyclic[file] ?? '')('src/a.ts');
		expect(found).toEqual({ direct: ['src/b.ts', 'src/user.ts'], through: [] });
	});

	it('does not follow a plain import as if it re-exported', () => {
		const importOnly: Record<string, string> = {
			'src/x.ts': 'export const x = 1;',
			'src/y.ts': "const y = 1; export { y }\nimport { x } from './x';",
			'src/z.ts': "import { x } from './y';"
		};
		const lookup = importerLookup(planner, Object.keys(importOnly), [], (file: string) => importOnly[file] ?? '');
		expect(lookup('src/x.ts')).toEqual({ direct: ['src/y.ts'], through: [] });
	});

	it('advises on the importers of a deleted module by its base path', () => {
		const after = { ...files };
		delete after[leaf];
		const lookup = importerLookup(planner, Object.keys(after), [leaf], (file: string) => after[file] ?? '');
		const [finding] = callerFindings([], [leaf], lookup);
		expect(finding).toMatchObject({ severity: 'advisory', path: leaf });
		expect(finding.message).toContain('Deleted. Imported by 6 files (3 directly, 3 through barrels)');
		expect(finding.message).toContain('src/lib/services/a.ts');
	});

	it('says nothing for a file nobody imports', () => {
		const lookup = importerLookup(planner, sources, [], read);
		expect(callerFindings([{ file: 'src/routes/page/+page.svelte', names: ['props Props'] }], [], lookup)).toEqual([]);
	});
});

describe('symlinkedModules', () => {
	it('tells a symlinked node_modules from a real one', () => {
		const temp = mkdtempSync(path.join(tmpdir(), 'agent-check-test-'));
		try {
			const linked = path.join(temp, 'linked');
			const real = path.join(temp, 'real');
			mkdirSync(linked);
			mkdirSync(path.join(real, 'node_modules'), { recursive: true });
			mkdirSync(path.join(temp, 'elsewhere'));
			symlinkSync(path.join(temp, 'elsewhere'), path.join(linked, 'node_modules'));
			expect(symlinkedModules(linked)).toBe(true);
			expect(symlinkedModules(real)).toBe(false);
			expect(symlinkedModules(path.join(temp, 'elsewhere'))).toBe(false);
		} finally {
			rmSync(temp, { recursive: true, force: true });
		}
	});
});
