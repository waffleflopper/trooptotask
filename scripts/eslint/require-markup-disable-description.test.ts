import { describe, it } from 'vitest';
import { RuleTester } from 'eslint';
import svelteParser from 'svelte-eslint-parser';
import rule from './require-markup-disable-description.mjs';

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({ languageOptions: { parser: svelteParser } });

tester.run('require-markup-disable-description', rule, {
	valid: [
		{ code: '<!-- eslint-disable-next-line shadcn/no-inline-styles -- chart width comes from data --><div></div>' },
		{ code: '<!-- a note about eslint-disable --><div></div>' }
	],
	invalid: [
		{
			code: '<!-- eslint-disable-next-line shadcn/no-inline-styles --><div></div>',
			errors: [{ messageId: 'missing' }]
		},
		{ code: '<!-- eslint-disable -->\n<div></div>', errors: [{ messageId: 'missing' }] }
	]
});
