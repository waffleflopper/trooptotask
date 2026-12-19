import { ESLint } from 'eslint';
import ts from 'typescript-eslint';
import { expect, it } from 'vitest';

const eslint = new ESLint({ overrideConfig: ts.configs.disableTypeChecked });

async function lint(code: string, filePath = 'src/features/personnel/editor.ts') {
	const [result] = await eslint.lintText(code, { filePath });
	expect(result.fatalErrorCount).toBe(0);
	return result.messages.filter((message) => message.ruleId === 'local/unsaved-work');
}

it.each([
	"window[`addEventListener`]('beforeunload', stop);",
	"import * as events from 'svelte/events'; events[`on`](window, 'beforeunload', stop);",
	"import { on } from 'svelte/events'; const w = window; on(w, 'beforeunload', stop);",
	"import { 'on' as listen } from 'svelte/events'; listen(window, 'beforeunload', stop);",
	"import { 'beforeNavigate' as intercept } from '$app/navigation';",
	"export { 'beforeNavigate' as intercept } from '$app/navigation';",
	"import * as events from 'svelte/events'; events.on(window, 'beforeunload', stop);",
	"import { on } from 'svelte/events'; on(globalThis, 'beforeunload', stop);",
	"import { on as listen } from 'svelte/events'; listen(window, 'beforeunload', stop);",
	"window['onbeforeunload'] = stop;",
	"import { on } from 'svelte/events'; on(window, 'beforeunload', stop);",
	"window['addEventListener']('beforeunload', stop);",
	'window.addEventListener(`beforeunload`, stop);',
	"addEventListener('beforeunload', stop);",
	"window.addEventListener('beforeunload', stop);",
	'window.onbeforeunload = stop;',
	"import { beforeNavigate as intercept } from '$app/navigation';",
	"export { beforeNavigate as intercept } from '$app/navigation';",
	"export * from '$app/navigation';",
	"import * as router from '$app/navigation'; router.beforeNavigate(stop);",
	"const { beforeNavigate } = await import('$app/navigation');",
	'const { beforeNavigate } = await import(`$app/navigation`);'
])('keeps cancellation inside the guard for %s', async (code) => {
	expect(await lint(code)).toHaveLength(1);
});

it('allows normal navigation and the guard itself', async () => {
	expect(await lint("import { goto, afterNavigate, onNavigate } from '$app/navigation';")).toHaveLength(0);
	expect(
		await lint("import { beforeNavigate } from '$app/navigation';", 'src/lib/stores/core/unsavedWork.svelte.ts')
	).toHaveLength(0);
});

it('leaves unrelated event helpers and other window events alone', async () => {
	expect(
		await lint(
			"import { on as listen } from 'svelte/events'; listen(window, 'resize', resize); on(window, 'beforeunload', stop);"
		)
	).toHaveLength(0);
});

it('checks Svelte scripts too', async () => {
	expect(
		await lint(
			`<script lang="ts">import { beforeNavigate } from '$app/navigation';</script>`,
			'src/routes/+page.svelte'
		)
	).toHaveLength(1);
});

it.each(['onbeforeunload', 'on:beforeunload'])(
	'rejects a competing window handler in markup through %s',
	async (attribute) => {
		expect(await lint(`<svelte:window ${attribute}={stop} />`, 'src/routes/+page.svelte')).toHaveLength(1);
	}
);
