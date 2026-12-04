import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Linter } from 'eslint';
import globals from 'globals';

const helpers = new URL('./', import.meta.url);
const modules = readdirSync(helpers).filter((name) => name.endsWith('.mjs') && !name.endsWith('.test.mjs'));

function sourceOf(name) {
	return readFileSync(new URL(name, helpers), 'utf8');
}

async function injectedFunctions() {
	const injected = new Set(
		modules.flatMap((name) =>
			[...sourceOf(name).matchAll(/\$\{(?:(\w+)\.toString\(\)|String\((\w+)\))\}/g)].map(
				([, method, call]) => method ?? call
			)
		)
	);
	return Promise.all(
		[...injected].map(async (identifier) => {
			const definition = new RegExp(`^export (?:async )?function ${identifier}\\(`, 'm');
			const module = modules.find((name) => definition.test(sourceOf(name)));
			assert.ok(module, `${identifier} is injected into the page but no helper exports it`);
			return { identifier, module, fn: (await import(new URL(module, helpers).href))[identifier] };
		})
	);
}

test('every function injected into the page through DevTools evaluation uses only browser globals', async () => {
	const linter = new Linter({ configType: 'flat' });
	const injected = await injectedFunctions();
	assert.ok(injected.length > 0, 'found the injected functions');
	for (const { identifier, module, fn } of injected) {
		const problems = linter.verify(`(${fn.toString()});`, [
			{
				languageOptions: { ecmaVersion: 'latest', sourceType: 'script', globals: globals.browser },
				rules: { 'no-undef': 'error' }
			}
		]);
		assert.deepEqual(
			problems.map((problem) => problem.message),
			[],
			`${module} ${identifier} must be self-contained because the page receives only its source text`
		);
	}
});
