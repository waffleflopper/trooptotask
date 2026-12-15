import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ESLint } from 'eslint';
import ts from 'typescript-eslint';

// One ESLint per eslint call in npm run lint, so a file passes only when every call does. The rule reads no type
// information, and building it parses the whole project.
const root = path.join(import.meta.dirname, '../..');
const lintScript: string = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).scripts.lint;
const passes = lintScript
	.split('&&')
	.filter((command) => command.trim().startsWith('eslint '))
	.map((command) => command.match(/--config\s+(\S+)/)?.[1] ?? 'eslint.config.js')
	.map(
		(config) =>
			new ESLint({
				cwd: root,
				overrideConfigFile: path.join(root, config),
				overrideConfig: ts.configs.disableTypeChecked
			})
	);

const files = {
	ts: 'src/features/dashboard/sections/needsYou.ts',
	reactive: 'src/lib/utils/laneWorkspace.svelte.ts',
	svelte: 'src/features/dashboard/components/NeedsYouQueue.svelte',
	ui: 'src/lib/components/ui/button/button.svelte',
	testSupport: 'src/routes/org/[orgId]/appShell.test-support.ts',
	test: 'src/features/dashboard/sections/dashboardSections.test.ts'
};

async function doubleAssertions(code: string, file: keyof typeof files) {
	const filePath = path.join(root, files[file]);
	const results = await Promise.all(passes.map((eslint) => eslint.lintText(code, { filePath })));
	const fatal = results.flatMap(([result]) => result.messages.filter((m) => m.fatal));
	if (fatal.length) throw new Error(`The fixture does not parse: ${fatal[0].message}`);
	return results.flatMap(([result]) =>
		result.messages
			.filter((m) => m.severity === 2 && m.message.includes('Asserting through unknown'))
			.map((m) => m.line)
	);
}

describe('double assertions through unknown', () => {
	it.each([
		['TypeScript', 'ts', 'export const count = (input: string) => input as unknown as number;\n'],
		[
			'multiline',
			'ts',
			'export const count = (input: string) =>\n\t(\n\t\tinput as\n\t\t\tunknown\n\t) as\n\t\tnumber;\n'
		],
		['commented', 'ts', 'export const count = (input: string) => input as /* widen */ unknown /* then */ as number;\n'],
		['parenthesized', 'ts', 'export const count = (input: string) => ((input as unknown)) as number;\n'],
		['angle-bracket', 'ts', 'export const count = (input: string) => <number>(<unknown>input);\n'],
		['non-null', 'ts', 'export const count = (input: string) => (input as unknown)! as number;\n'],
		['satisfies', 'ts', 'export const count = (input: string) => (input as unknown satisfies unknown) as number;\n'],
		['reactive TypeScript', 'reactive', 'export class Counter {\n\tcount = $state(("1" as unknown as number));\n}\n'],
		[
			'a Svelte script',
			'svelte',
			'<script lang="ts">\n\tlet { input }: { input: string } = $props();\n\tconst count = input as unknown as number;\n</script>\n\n<p>{count}</p>\n'
		],
		[
			'Svelte markup',
			'svelte',
			'<script lang="ts">\n\tlet { input }: { input: string } = $props();\n</script>\n\n<p>{(input as unknown as number).toFixed(1)}</p>\n'
		],
		[
			'a ui component',
			'ui',
			'<script lang="ts">\n\tlet { input }: { input: string } = $props();\n\tconst count = input as unknown as number;\n</script>\n\n<p>{count}</p>\n'
		]
	] as const)('rejects %s', async (_, file, code) => {
		expect(await doubleAssertions(code, file)).toHaveLength(1);
	});

	it.each([
		[
			'an unknown value narrowed by a guard',
			'ts',
			"export function count(input: unknown): number {\n\tconst widened = input as unknown;\n\treturn typeof widened === 'number' ? widened : 0;\n}\n"
		],
		[
			'the pattern inside strings and comments',
			'ts',
			"// input as unknown as number\nexport const hint = 'input as unknown as number';\nexport const note = `input as unknown as ${'number'}`;\n"
		],
		[
			'a test double in a test-support file',
			'testSupport',
			"export const cookies = { getAll: () => [] } as unknown as import('@sveltejs/kit').Cookies;\n"
		],
		[
			'a test double in a test file',
			'test',
			"import { it } from 'vitest';\nit('stands in', () => {\n\tvoid ({} as unknown as Response);\n});\n"
		]
	] as const)('passes %s', async (_, file, code) => {
		expect(await doubleAssertions(code, file)).toEqual([]);
	});
});
