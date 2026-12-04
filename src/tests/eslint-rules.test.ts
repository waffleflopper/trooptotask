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
	it.each([
		"import * as Dialog from '$lib/components/ui/dialog';",
		"import * as Dialog from '$lib/components/ui/dialog/index.js';",
		"import DialogContent from '$lib/components/ui/dialog/dialog-content.svelte';",
		"import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';",
		"import { Dialog } from 'bits-ui';",
		"import { Chart } from 'layerchart';",
		"import { Svg } from 'layerchart/svg';"
	])('rejects %s', async (line) => {
		expect(await restrictedRules(svelte(line), feature)).toEqual(['no-restricted-imports']);
	});

	it('allows the focus helper from the dialog module', async () => {
		expect(
			await restrictedRules(svelte("import { focusAfterDialogCloses } from '$lib/components/ui/dialog';"), feature)
		).toEqual([]);
	});
});

describe('committed tests run the whole suite', () => {
	it.each([
		"it.only('a', () => {});",
		"it.concurrent.only('a', () => {});",
		"describe.sequential.skip('a', () => {});",
		"test.skipIf(true)('a', () => {});",
		"it.runIf(false)('a', () => {});",
		"test('a', { skip: true }, () => {});",
		"it('a', (ctx) => { ctx.skip(); });",
		'expect(value).toMatchSnapshot();'
	])('rejects %s', async (line) => {
		expect(await restrictedRules(line, 'src/example.test.ts')).toContain('no-restricted-syntax');
	});

	it('covers node test files under scripts', async () => {
		expect(await restrictedRules("test.skip('a', () => {});", 'scripts/example/a.test.mjs')).toEqual([
			'no-restricted-syntax'
		]);
	});
});

describe('raw palette colors in app source', () => {
	it.each([
		['<div class="border-l-red-500"></div>'],
		['<div class="ring-offset-blue-500"></div>'],
		['<div class:bg-red-500={on}></div>']
	])('rejects %s', async (markup) => {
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

	it.each([feature, 'src/routes/org/[orgId]/example/+page.svelte', 'src/lib/components/Example.svelte'])(
		'rejects svelte-sonner in %s',
		async (filePath) => {
			expect(await restrictedRules(svelte(sonner), filePath)).toEqual(['no-restricted-imports']);
		}
	);

	it.each([
		['src/lib/stores/toast.svelte.ts', sonner],
		['src/lib/components/ui/sonner/sonner.svelte', svelte(sonner)],
		['src/features/example/Example.test.ts', sonner]
	])('allows svelte-sonner in %s', async (filePath, code) => {
		expect(await restrictedRules(code, filePath)).toEqual([]);
	});

	it.each(['src/lib/stores/toast.svelte.ts', 'src/features/example/Example.test.ts'])(
		'still rejects the icon package root in %s',
		async (filePath) => {
			expect(await restrictedRules("import { X } from '@lucide/svelte';", filePath)).toEqual(['no-restricted-imports']);
		}
	);
});
