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

describe('assertions in promise callbacks', () => {
	async function promiseRules(code: string, filePath: string) {
		const [result] = await eslint.lintText(code, { filePath });
		return result.messages.map((message) => message.ruleId);
	}

	it.each([
		['src/example.test.ts', "it('a', () => { load().then((row) => expect(row.role).toBe('member')); });"],
		['scripts/example/a.test.ts', "it('a', () => { save().catch((e) => expect(e.message).toBe('denied')); });"]
	])('rejects an unawaited callback in %s', async (filePath, code) => {
		expect(await promiseRules(code, filePath)).toEqual(['vitest/valid-expect-in-promise']);
	});

	it.each([
		"it('a', async () => { await load().then((row) => expect(row.role).toBe('member')); });",
		"it('a', () => load().then((row) => expect(row.role).toBe('member')));",
		"it('a', () => { fc.assert(fc.property(fc.integer(), (n) => { if (n > 0) expect(-n).toBeLessThan(0); })); });"
	])('allows %s', async (code) => {
		expect(await promiseRules(code, 'src/example.test.ts')).toEqual([]);
	});
});

describe('raw palette colors in app source', () => {
	it.each([['<div class="bg-red-500"></div>']])('rejects %s', async (markup) => {
		expect(await restrictedRules(svelte('let on = true;', markup), feature)).toEqual(['no-restricted-syntax']);
	});

	it('allows design token classes', async () => {
		expect(
			await restrictedRules(
				svelte('let on = true;', '<div class="border-l-border" class:bg-muted={on}></div>'),
				feature
			)
		).toEqual([]);
	});
});

describe('colored left stripes mark row state only', () => {
	it.each([
		['<div class="rounded-md border-l-3 border-l-accent bg-card"></div>'],
		['<div class="rounded-md border-l-3 border-accent bg-card"></div>'],
		["<div class={['border-l-2', on ? 'border-l-destructive' : 'border-l-border']}></div>"],
		['<div class="border-l-3 border-l-info lg:border-l-0"></div>'],
		['<div class="flex" class:border-l-success={on}></div>'],
		["<div class={['border-l-3', 'border-accent']}></div>"],
		['<div class="border-l-3" class:border-accent={on}></div>'],
		['<div class="border-l-3 border-l-expiring"></div>']
	])('rejects %s', async (markup) => {
		expect(await restrictedRules(svelte('let on = true;', markup), feature)).toContain('no-restricted-syntax');
	});

	it.each([
		['<div class="border-l-3 border-l-border pl-4"></div>'],
		['<div class="border-l-3 border-foreground pl-4"></div>'],
		['<div class="border border-border border-l-0 border-l-transparent"></div>'],
		['<div class="rounded-md border border-danger/30 bg-danger-muted/50"></div>'],
		['<div class="border border-danger/30 border-l-2 border-l-border"></div>'],
		["<div class={['border-l-3', 'border-border']}></div>"]
	])('allows %s', async (markup) => {
		expect(await restrictedRules(svelte('', markup), feature)).toEqual([]);
	});

	it('allows a stripe in a row-state file', async () => {
		const markup = '<div class="border-l-3 border-l-accent"></div>';
		expect(await restrictedRules(svelte('', markup), 'src/features/personnel/components/GroupEditor.svelte')).toEqual(
			[]
		);
		expect(
			await restrictedRules(svelte('', markup), 'src/lib/components/patterns/readiness-items/attention-list.svelte')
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
