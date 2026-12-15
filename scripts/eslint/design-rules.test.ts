import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ESLint } from 'eslint';
import ts from 'typescript-eslint';

// One ESLint per eslint call in npm run lint, so a file passes only when every call does. Type information plays no
// part in suppressions, and building it parses the whole project.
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
const component = path.join(root, 'src/features/training/components/TrainingRecordItem.svelte');
const script = path.join(root, 'src/features/training/contexts/TrainingPageContext.svelte.ts');

async function lintErrors(code: string, filePath: string) {
	const results = await Promise.all(passes.map((eslint) => eslint.lintText(code, { filePath })));
	return results.flatMap(([result]) => result.messages.filter((m) => m.severity === 2).map((m) => m.ruleId));
}

const inlineStyle = '<div style="width: 10px"></div>';

describe('design rules', () => {
	it.each([
		['no directive', inlineStyle],
		['an explained blanket markup disable', `<!-- eslint-disable -- width comes from data -->\n${inlineStyle}`],
		['an explained disable-line', `${inlineStyle}<!-- eslint-disable-line -- width comes from data -->`],
		[
			'an explained next-line disable in a mixed rule list',
			`<!-- eslint-disable-next-line svelte/no-at-html-tags, shadcn/no-inline-styles -- width comes from data -->\n${inlineStyle}`
		],
		[
			'an explained script block disable',
			`<script lang="ts">\n/* eslint-disable shadcn/no-inline-styles -- width comes from data */\n</script>\n${inlineStyle}`
		],
		[
			'an explained script blanket disable',
			`<script lang="ts">\n/* eslint-disable -- width comes from data */\n</script>\n${inlineStyle}`
		],
		[
			'an inline config comment',
			`<script lang="ts">\n/* eslint shadcn/no-inline-styles: off -- width comes from data */\n</script>\n${inlineStyle}`
		]
	])('rejects an inline style with %s', async (_, code) => {
		expect(await lintErrors(code, component)).toContain('shadcn/no-inline-styles');
	});

	it('rejects an explained script disable in a TypeScript file', async () => {
		const code = `import { cn } from '$lib/utils';\n// eslint-disable-next-line shadcn/no-arbitrary-values -- legacy width\nexport const width = cn('w-[13px]');\n`;
		expect(await lintErrors(code, script)).toContain('shadcn/no-arbitrary-values');
	});

	it('passes a component that styles through tokens and a custom property', async () => {
		const code = `<script lang="ts">\nlet { pct }: { pct: number } = $props();\n</script>\n<div class="h-2 w-(--bar-width) rounded-full bg-primary" style:--bar-width="{pct}%"></div>\n`;
		expect(await lintErrors(code, component)).toEqual([]);
	});

	it('keeps explained disables for unrelated rules', async () => {
		const code = `<script lang="ts">\nlet { html }: { html: string } = $props();\n</script>\n<!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitized server HTML -->\n<p class="text-sm">{@html html}</p>\n`;
		expect(await lintErrors(code, component)).toEqual([]);
	});

	it('refuses to load beside a suppressions file', () => {
		const cwd = mkdtempSync(path.join(tmpdir(), 'eslint-suppressions-'));
		try {
			writeFileSync(path.join(cwd, 'eslint-suppressions.json'), '{}');
			const config = pathToFileURL(path.join(root, 'eslint.config.js')).href;
			expect(() =>
				execFileSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(config)})`], {
					cwd,
					stdio: 'pipe'
				})
			).toThrow(/forbids suppressions/);
		} finally {
			rmSync(cwd, { recursive: true, force: true });
		}
	});
});
