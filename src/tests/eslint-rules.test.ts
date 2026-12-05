import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const eslint = new ESLint({ cwd: process.cwd() });

async function restrictedRules(code: string, filePath: string) {
	const [result] = await eslint.lintText(code, { filePath });
	return result.messages
		.filter((message) => message.ruleId?.startsWith('no-restricted-'))
		.map((message) => message.ruleId);
}

const feature = 'src/features/example/Example.svelte';
const svelte = (script: string, markup = '') => `<script lang="ts">\n${script}\n</script>\n${markup}\n`;

describe('dialog and chart primitives in routes and features', () => {
	it.each(["import * as Dialog from '$lib/components/ui/dialog';"])('rejects %s', async (line) => {
		expect(await restrictedRules(svelte(line), feature)).toEqual(['no-restricted-imports']);
	});

	it('allows the focus helper from the dialog module', async () => {
		expect(
			await restrictedRules(svelte("import { focusAfterDialogCloses } from '$lib/components/ui/dialog';"), feature)
		).toEqual([]);
	});
});

describe('committed tests run the whole suite', () => {
	it.each(["it.only('a', () => {});"])('rejects %s', async (line) => {
		expect(await restrictedRules(line, 'src/example.test.ts')).toContain('no-restricted-syntax');
	});

	it('covers node test files under scripts', async () => {
		expect(await restrictedRules("test.skip('a', () => {});", 'scripts/example/a.test.mjs')).toEqual([
			'no-restricted-syntax'
		]);
	});
});

describe('raw palette colors in app source', () => {
	it.each([['<div class="border-l-red-500"></div>']])('rejects %s', async (markup) => {
		expect(await restrictedRules(svelte('let on = true;', markup), feature)).toEqual(['no-restricted-syntax']);
	});

	it('allows design token classes', async () => {
		expect(
			await restrictedRules(
				svelte('let on = true;', '<div class="border-l-accent" class:bg-muted={on}></div>'),
				feature
			)
		).toEqual([]);
	});
});

describe('toasts go through toastStore', { timeout: 30_000 }, () => {
	const sonner = "import { toast } from 'svelte-sonner';";

	it.each([feature])('rejects svelte-sonner in %s', async (filePath) => {
		expect(await restrictedRules(svelte(sonner), filePath)).toEqual(['no-restricted-imports']);
	});

	it.each([['src/lib/stores/toast.svelte.ts', sonner]])('allows svelte-sonner in %s', async (filePath, code) => {
		expect(await restrictedRules(code, filePath)).toEqual([]);
	});
});
