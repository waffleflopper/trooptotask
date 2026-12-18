import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { changedExports, exportedApi, outcome, parseDiff } from './agent-check.mjs';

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
			'export function total(a: number, b: number) {',
			'\treturn a + b;',
			'}',
			'export const double = (n: number) => n * 2;',
			'function helper() {}'
		].join('\n');
		const after = [
			'/** Adds both values. */',
			'export function total(a: number, b: number) {',
			'\tconst sum = a + b;',
			'\treturn sum;',
			'}',
			'export const double = (n: number) => n + n;',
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
