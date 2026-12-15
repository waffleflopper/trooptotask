import ts from 'typescript-eslint';
import svelteParser from 'svelte-eslint-parser';
import { designRules, ignores } from './eslint.config.js';

// The design rules alone, with every eslint-disable and inline config comment ignored, so none can silence them.
// eslint-plugin-svelte's processor applies markup disables itself, so this config leaves the processor out.
export default [
	{ files: ['**/*.svelte'], languageOptions: { parser: svelteParser, parserOptions: { parser: ts.parser } } },
	{ files: ['**/*.ts'], languageOptions: { parser: ts.parser } },
	...designRules,
	ignores,
	{ linterOptions: { noInlineConfig: true } }
];
