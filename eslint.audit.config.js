import ts from 'typescript-eslint';
import { ignores, typeChecked } from './eslint.config.js';

// Type-aware rules too noisy or too slow to enforce, over the files npm run lint type-checks. Run
// npm run lint:audit, or npx eslint --config eslint.audit.config.js <paths> for a narrower report. Inline directives
// are ignored so every finding shows.
// - no-unsafe-type-assertion: about 490 findings. Most narrow parsed JSON, database rows or test-shaped values; each
//   needs a decoder or a guard decided at its boundary.
// - no-unnecessary-condition: about 520 findings, mostly defensive checks on values the types call non-null.
// - no-unsafe-assignment, no-unsafe-return: about 70 findings, mostly Response.json() in client request helpers, plus
//   values imported from .svelte files, which this type information cannot see.
// - no-misused-promises: no findings, but it added about 9 seconds (26%) to each eslint run.
export default [
	{
		...typeChecked,
		plugins: { '@typescript-eslint': ts.plugin },
		languageOptions: { ...typeChecked.languageOptions, parser: ts.parser },
		rules: {
			'@typescript-eslint/no-unsafe-type-assertion': 'warn',
			'@typescript-eslint/no-unnecessary-condition': 'warn',
			'@typescript-eslint/no-unsafe-assignment': 'warn',
			'@typescript-eslint/no-unsafe-return': 'warn',
			'@typescript-eslint/no-misused-promises': 'warn'
		}
	},
	ignores,
	{ linterOptions: { noInlineConfig: true } }
];
