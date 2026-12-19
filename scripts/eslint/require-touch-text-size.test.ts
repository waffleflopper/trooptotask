import { describe, it } from 'vitest';
import { RuleTester } from 'eslint';
import svelteParser from 'svelte-eslint-parser';
import tsParser from '@typescript-eslint/parser';
import rule from './require-touch-text-size.mjs';

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({
	languageOptions: { parser: svelteParser, parserOptions: { parser: tsParser } }
});

tester.run('require-touch-text-size', rule, {
	valid: [
		{ code: '<Input class="text-sm" />' },
		{ code: '<input class="text-sm pointer-coarse:text-base" />' },
		{ code: '<input type="checkbox" class="text-sm" />' },
		{ code: '<input class="file:text-sm placeholder:text-xs md:not-pointer-coarse:text-sm" />' }
	],
	invalid: [
		{ code: '<input class="h-8 text-sm" />', errors: [{ messageId: 'small' }] },
		{ code: "<select class={['md:text-xs', wide && 'w-full']}></select>", errors: [{ messageId: 'small' }] },
		{ code: '<textarea class:text-sm={dense}></textarea>', errors: [{ messageId: 'small' }] },
		{ code: '<p class="pointer-coarse:text-base">Body</p>', errors: [{ messageId: 'notField' }] }
	]
});
