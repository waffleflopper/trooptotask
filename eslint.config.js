import js from '@eslint/js';
import ts from 'typescript-eslint';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';
import requireSettledEnhance from './scripts/eslint/require-settled-enhance.mjs';

// The package root evaluates all ~7,300 icons, which costs every test file that reaches it about two seconds.
const iconImports = [
	{ name: '@lucide/svelte', message: "Import each icon from '@lucide/svelte/icons/<name>'." },
	{ name: '@lucide/svelte/icons', message: "Import each icon from '@lucide/svelte/icons/<name>'." }
];
const palette =
	'(bg|text|border(?:-[xytrblse])?|ring(?:-offset)?|inset-ring|inset-shadow|fill|stroke|from|to|via|outline|divide|decoration|placeholder|caret|accent|shadow)-(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-[0-9]+';
const paletteMessage = 'Use a design token class from src/app.css, not a raw Tailwind palette color.';

export default ts.config(
	js.configs.recommended,
	...ts.configs.recommended,
	...svelte.configs['flat/recommended'],
	{
		languageOptions: {
			globals: { ...globals.browser, ...globals.node }
		}
	},
	{
		files: ['**/*.svelte'],
		languageOptions: {
			parserOptions: { parser: ts.parser }
		}
	},
	{
		files: ['src/**/*.svelte'],
		ignores: ['src/**/*.test.svelte', 'src/**/test-support/**'],
		plugins: { local: { rules: { 'require-settled-enhance': requireSettledEnhance } } },
		rules: { 'local/require-settled-enhance': 'error' }
	},
	{
		files: ['**/*.svelte.ts', '**/*.svelte.js'],
		languageOptions: {
			parserOptions: { parser: ts.parser }
		}
	},
	{
		rules: {
			// No `any` — use `unknown` and narrow the type. To override per-line:
			//   // eslint-disable-next-line @typescript-eslint/no-explicit-any -- <reason>
			'@typescript-eslint/no-explicit-any': 'error',

			'@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],

			// Svelte reactive statements trigger this incorrectly
			'@typescript-eslint/no-unused-expressions': 'off',

			// This app uses static href strings, not resolve() — not applicable
			'svelte/no-navigation-without-resolve': 'off',

			// SvelteMap/SvelteDate not needed for non-reactive contexts (stores, server code)
			// and would require large refactors — warn for awareness, don't block
			'svelte/prefer-svelte-reactivity': 'warn',

			// Good practice but not blocking — many existing {#each} blocks lack keys
			'svelte/require-each-key': 'warn',

			// Writable $derived is a newer Svelte 5 pattern — refactor incrementally
			'svelte/prefer-writable-derived': 'warn',

			'no-fallthrough': ['error', { commentPattern: 'falls?\\s*through' }],

			// Allow hasOwnProperty — Object.hasOwn not available in all target envs
			'no-prototype-builtins': 'off',

			'no-restricted-imports': ['error', { paths: iconImports }]
		}
	},
	{
		files: ['src/**/*.ts', 'src/**/*.svelte'],
		ignores: ['src/**/*.test.ts', 'src/**/test-support/**'],
		rules: {
			// Server boundaries trust only RequestFailure; a structural { status } error becomes a generic 500.
			'no-restricted-syntax': [
				'error',
				{
					selector:
						"CallExpression[callee.object.name='Object'][callee.property.name='assign'][arguments.0.type='NewExpression'][arguments.0.callee.name='Error'] > ObjectExpression > Property[key.name='status']",
					message: "Throw RequestFailure (or fail()) from '$lib/errors' instead of attaching a status to an Error."
				},
				{ selector: `Literal[value=/\\b${palette}\\b/]`, message: paletteMessage },
				{ selector: `TemplateElement[value.raw=/\\b${palette}\\b/]`, message: paletteMessage },
				{ selector: `SvelteLiteral[value=/\\b${palette}\\b/]`, message: paletteMessage },
				{ selector: `SvelteDirective[kind='Class'] SvelteName[name=/^${palette}$/]`, message: paletteMessage }
			]
		}
	},
	{
		// Routes and features compose the shared dialog and chart patterns instead of the primitives under them.
		files: ['src/routes/**/*.{ts,svelte}', 'src/features/**/*.{ts,svelte}'],
		ignores: ['src/**/*.test.ts', 'src/**/test-support/**'],
		rules: {
			'no-restricted-imports': [
				'error',
				{
					paths: [
						...iconImports,
						{
							name: 'bits-ui',
							importNames: ['Dialog', 'AlertDialog'],
							message: 'Use AppDialog for content and forms, or ConfirmDialog for confirmations.'
						}
					],
					patterns: [
						{
							regex: '^\\$lib/components/ui/dialog(/|$)',
							allowImportNames: ['focusAfterDialogCloses'],
							message: 'Use AppDialog for content and forms, or ConfirmDialog for confirmations.'
						},
						{ regex: '^\\$lib/components/ui/alert-dialog(/|$)', message: 'Use ConfirmDialog for confirmations.' },
						{
							regex: '^layerchart(/|$)',
							message: 'Use the report chart pattern in $lib/components/patterns/report-chart.'
						}
					]
				}
			]
		}
	},
	{
		// A committed test never narrows or skips the suite, and never snapshots markup.
		files: ['src/**/*.test.ts', 'scripts/**/*.test.{ts,mjs}', '.agents/**/*.test.mjs'],
		rules: {
			'no-restricted-syntax': [
				'error',
				{
					selector:
						':matches(MemberExpression[object.name=/^(it|test|describe|suite)$/], MemberExpression[object.object.name=/^(it|test|describe|suite)$/])[property.name=/^(only|skip|todo|skipIf|runIf)$/]',
					message: 'Commit the whole suite: no focused, skipped or todo tests.'
				},
				{
					selector:
						':matches(CallExpression[callee.name=/^(it|test|describe|suite)$/], CallExpression[callee.object.name=/^(it|test|describe|suite)$/]) > ObjectExpression > Property[key.name=/^(only|skip|todo)$/]',
					message: 'Commit the whole suite: no focused, skipped or todo tests.'
				},
				{
					selector: 'CallExpression[callee.object.name=/^(t|ctx|context)$/][callee.property.name=/^(skip|todo)$/]',
					message: 'Commit the whole suite: no focused, skipped or todo tests.'
				},
				{
					selector:
						'CallExpression[callee.property.name=/^(toMatchSnapshot|toMatchInlineSnapshot|toMatchFileSnapshot|toThrowErrorMatchingSnapshot|toThrowErrorMatchingInlineSnapshot)$/]',
					message: 'Assert the behavior, not a snapshot of it.'
				}
			]
		}
	},
	{
		// Vercel can drop work still running after the response, so a discarded promise fails lint; mark intentional fire-and-forget with `void`.
		files: ['src/**/*.ts'],
		ignores: ['src/**/*.test.ts', 'src/**/test-support/**'],
		languageOptions: {
			parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname }
		},
		rules: {
			'@typescript-eslint/no-floating-promises': 'error'
		}
	},
	{
		ignores: [
			'src/lib/server/database.types.ts',
			'supabase/current-schema.sql',
			'.svelte-kit/',
			'.pi/',
			'build/',
			'node_modules/',
			'.claude/',
			'.superpowers/',
			'.sandcastle/',
			'.worktrees/',
			'.vercel/',
			'tmp/'
		]
	}
);
