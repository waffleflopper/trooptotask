import { existsSync } from 'node:fs';
import js from '@eslint/js';
import ts from 'typescript-eslint';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';
import vitest from '@vitest/eslint-plugin';
import { plugin as shadcn } from '@shadcn/lint';
import comments from '@eslint-community/eslint-plugin-eslint-comments/configs';
import unsavedWork from './scripts/eslint/unsaved-work.mjs';
import requireSettledEnhance from './scripts/eslint/require-settled-enhance.mjs';
import requireMarkupDisableDescription from './scripts/eslint/require-markup-disable-description.mjs';
import requireTouchTextSize from './scripts/eslint/require-touch-text-size.mjs';

// The package root evaluates all ~7,300 icons, which costs every test file that reaches it about two seconds.
const iconImports = [
	{ name: '@lucide/svelte', message: "Import each icon from '@lucide/svelte/icons/<name>'." },
	{ name: '@lucide/svelte/icons', message: "Import each icon from '@lucide/svelte/icons/<name>'." }
];
const sonnerImport = {
	name: 'svelte-sonner',
	message: "Use toastStore from '$lib/stores/toast.svelte' so failure toasts can offer Report error."
};
const sonnerImporters = ['src/lib/stores/toast.svelte.ts', 'src/lib/components/ui/sonner/sonner.svelte'];
const palette =
	'(bg|text|border(?:-[xytrblse])?|ring(?:-offset)?|inset-ring|inset-shadow|fill|stroke|from|to|via|outline|divide|decoration|placeholder|caret|accent|shadow)-(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-[0-9]+';
const paletteMessage = 'Use a design token class from src/app.css, not a raw Tailwind palette color.';
// Four text sizes by role, defined in src/app.css. 16px (text-base) exists only so inputs do not trigger iOS zoom.
const textBase = '(^|[\\s:!])text-base(\\/\\S+)?($|\\s)';
const textBaseMessage =
	'text-base (16px) is only for inputs in src/lib/components/ui. Use text-sm for body and controls.';

// A colored left stripe marks a row's state (selected, expanded, ranked status) and nothing else. It is either
// border-l-<color>, or a left border width beside a separate border-<color> class with no full border. Any color not in
// the neutral list is colored, so a new token fails closed. The allowed files are listed in docs/design-rules.md.
const stripeNeutral =
	'(border|input|transparent|current|inherit|foreground|muted-foreground|muted|background|card|popover|sidebar-border)(?![\\w-])';
const stripeClass = `(^|[\\s:!])border-[ls]-(?!${stripeNeutral})[a-z]`;
const stripeWidth = '(^|[\\s:!])border-[ls](-[1-8])?(?![\\w-])';
const stripeColor = `(^|[\\s:!])border-(?!${stripeNeutral}|[xytrblse](?![a-z])|solid|dashed|dotted|double|none|hidden|collapse|separate|spacing|opacity)[a-z]`;
const stripeBox = '(^|[\\s:!])border(-[0-9])?(?![\\w-])';
const stripePair = `^(?=[\\s\\S]*${stripeWidth})(?=[\\s\\S]*${stripeColor})(?![\\s\\S]*${stripeBox})`;
// A width and a color in separate strings of one element, cn() call or class array.
const classText = (regex, directive) =>
	`:matches(Literal[value=/${regex}/], TemplateElement[value.raw=/${regex}/], SvelteLiteral[value=/${regex}/], SvelteName[name=/${directive}/])`;
const stripeSplit = `:matches(SvelteStartTag, CallExpression, ArrayExpression):has(${classText(stripeWidth, '(^|:)border-[ls](-[1-8])?$')}):has(${classText(stripeColor, '(^|:)border-(accent|primary|secondary|destructive|danger|warning|info|success|ring|chart)')}):not(:has(${classText(stripeBox, '(^|:)border(-[0-9])?$')}))`;
const stripeMessage =
	'A colored left stripe is only for row state. Use Alert or Card for a callout, or drop the stripe. See Approved exceptions in docs/design-rules.md.';
const stripeAllowed = [
	'src/features/personnel/components/GroupEditor.svelte',
	'src/features/personnel/components/GroupTreeEditor.svelte',
	'src/features/platform-admin/components/inbox/InboxQueue.svelte',
	'src/features/platform-admin/components/inbox/inboxTones.ts',
	'src/features/platform-admin/components/announcements/WhatsNewPage.svelte',
	'src/features/training/components/TrainingRecordItem.svelte',
	'src/lib/components/public/landing/ScopedAccess.svelte',
	'src/lib/components/patterns/readiness-items/**'
];

const screenHeight = '(^|[\\s:!])((min|max)-)?h-screen!?($|\\s)';
const screenHeightMessage = 'Use h-dvh, min-h-dvh or max-h-dvh. 100vh runs under mobile browser toolbars.';
const screenHeightSyntax = [
	{ selector: `Literal[value=/${screenHeight}/]`, message: screenHeightMessage },
	{ selector: `TemplateElement[value.raw=/${screenHeight}/]`, message: screenHeightMessage },
	{ selector: `SvelteLiteral[value=/${screenHeight}/]`, message: screenHeightMessage },
	{
		selector: "SvelteDirective[kind='Class'] SvelteName[name=/(^|:)!?((min|max)-)?h-screen!?$/]",
		message: screenHeightMessage
	}
];

const restrictedSyntax = [
	...screenHeightSyntax,
	{
		selector:
			"CallExpression[callee.object.name='Object'][callee.property.name='assign'][arguments.0.type='NewExpression'][arguments.0.callee.name='Error'] > ObjectExpression > Property[key.name='status']",
		message: "Throw RequestFailure (or fail()) from '$lib/errors' instead of attaching a status to an Error."
	},
	{ selector: `Literal[value=/\\b${palette}\\b/]`, message: paletteMessage },
	{ selector: `TemplateElement[value.raw=/\\b${palette}\\b/]`, message: paletteMessage },
	{ selector: `SvelteLiteral[value=/\\b${palette}\\b/]`, message: paletteMessage },
	{ selector: `SvelteDirective[kind='Class'] SvelteName[name=/^${palette}$/]`, message: paletteMessage }
];
// Test doubles in *.test-support.* files may stand in for a partial type. Application code narrows instead.
const assertion = ':matches(TSAsExpression, TSTypeAssertion)';
const throughUnknown = `${assertion}[typeAnnotation.type="TSUnknownKeyword"]`;
const doubleAssertion = {
	selector: `${assertion} > ${throughUnknown}, ${assertion} > :matches(TSNonNullExpression, TSSatisfiesExpression) > ${throughUnknown}`,
	message: 'Narrow the value at its source or with a guard. Asserting through unknown skips the type check.'
};
const textBaseSyntax = [
	{ selector: `Literal[value=/${textBase}/]`, message: textBaseMessage },
	{ selector: `TemplateElement[value.raw=/${textBase}/]`, message: textBaseMessage },
	{ selector: `SvelteLiteral[value=/${textBase}/]`, message: textBaseMessage },
	{ selector: "SvelteDirective[kind='Class'] SvelteName[name=/(^|:)text-base$/]", message: textBaseMessage }
];

const stripeSyntax = [
	{ selector: `Literal[value=/${stripeClass}/]`, message: stripeMessage },
	{ selector: `Literal[value=/${stripePair}/]`, message: stripeMessage },
	{ selector: `TemplateElement[value.raw=/${stripeClass}/]`, message: stripeMessage },
	{ selector: `TemplateElement[value.raw=/${stripePair}/]`, message: stripeMessage },
	{ selector: `SvelteLiteral[value=/${stripeClass}/]`, message: stripeMessage },
	{ selector: `SvelteLiteral[value=/${stripePair}/]`, message: stripeMessage },
	{ selector: stripeSplit, message: stripeMessage },
	{
		selector: `SvelteDirective[kind='Class'] SvelteName[name=/(^|:)border-[ls]-(?!${stripeNeutral})[a-z]/]`,
		message: stripeMessage
	}
];

// Application TypeScript with type information. Svelte files and tests stay outside it.
export const typeChecked = {
	files: ['src/**/*.ts'],
	ignores: ['src/**/*.test.ts', 'src/**/test-support/**'],
	languageOptions: {
		parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname }
	}
};

export const ignores = {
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
		'tmp/',
		// Self-contained iOS trial with its own package.json.
		'mobile/'
	]
};

// docs/design-rules.md forbids suppressing these rules. eslint.design.config.js runs them again with every inline
// directive ignored, and the check below refuses a suppressions file.
export const designRules = [
	{
		// @shadcn/lint discovers components and the theme from components.json.
		files: ['src/**/*.{svelte,ts}'],
		plugins: { shadcn },
		settings: { shadcn: { note: 'Design rules and approved exceptions: docs/design-rules.md' } },
		rules: {
			'shadcn/no-raw-colors': 'error',
			'shadcn/no-unknown-classes': [
				'error',
				{
					// Marker classes emitted by shadcn-svelte components and svelte-sonner, and hooks that
					// verify-trooptotask recipes select on. None of them carry styles.
					allow: [
						'cn-*',
						'toaster',
						'calendar',
						'calendar-body',
						'calendar-grid',
						'virtual-row',
						'virtual-row--*',
						'personnel-row'
					]
				}
			],
			// Approved exceptions live in docs/design-rules.md. Add one only with Robert's approval.
			'shadcn/no-restyle': ['error', { allow: ['layout', 'truncate'] }],
			// Grid templates, calc() and var() expressions only. Whole-pixel and rem values use scale classes.
			'shadcn/no-arbitrary-values': ['error', { allow: ['grid-cols-*', 'grid-rows-*', '*calc(*', '*var(*'] }],
			'shadcn/no-inline-styles': 'error',
			'shadcn/require-static-classes': 'error',
			// eslint.config.js repeats these in restrictedSyntax, because its later blocks replace this rule's options.
			'no-restricted-syntax': ['error', ...screenHeightSyntax]
		}
	},
	{
		// Components own their appearance, so these three rules check only the pages that use them.
		files: ['src/lib/components/ui/**'],
		rules: {
			'shadcn/no-restyle': 'off',
			'shadcn/no-arbitrary-values': 'off',
			'shadcn/require-static-classes': 'off'
		}
	}
];

// The ESLint CLI applies eslint-suppressions.json from the working directory without any flag.
if (existsSync('eslint-suppressions.json')) {
	throw new Error('Delete eslint-suppressions.json and fix the violations. docs/design-rules.md forbids suppressions.');
}

const local = {
	rules: {
		'unsaved-work': unsavedWork,
		'require-settled-enhance': requireSettledEnhance,
		'require-markup-disable-description': requireMarkupDisableDescription,
		'require-touch-text-size': requireTouchTextSize
	}
};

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
		plugins: comments.recommended.plugins,
		rules: { '@eslint-community/eslint-comments/require-description': 'error' }
	},
	{
		files: ['**/*.svelte'],
		plugins: { local },
		rules: { 'local/require-markup-disable-description': 'error' }
	},
	{
		files: ['**/*.svelte'],
		languageOptions: {
			parserOptions: { parser: ts.parser }
		}
	},
	...designRules,
	{
		files: ['src/**/*.{js,ts,svelte}'],
		ignores: ['src/lib/stores/core/unsavedWork.svelte.ts'],
		plugins: { local },
		rules: { 'local/unsaved-work': 'error' }
	},
	{
		files: ['src/**/*.svelte'],
		ignores: ['src/**/*.test-support.svelte', 'src/**/test-support/**'],
		plugins: { local },
		rules: { 'local/require-settled-enhance': 'error' }
	},
	{
		files: ['src/**/*.svelte'],
		ignores: ['src/**/*.test-support.svelte', 'src/**/test-support/**'],
		rules: { 'local/require-touch-text-size': 'error' }
	},
	{
		files: ['**/*.svelte.ts', '**/*.svelte.js'],
		languageOptions: {
			parserOptions: { parser: ts.parser }
		}
	},
	{
		rules: {
			'@typescript-eslint/no-explicit-any': 'error',

			'@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],

			'svelte/no-navigation-without-resolve': 'off',

			'svelte/prefer-svelte-reactivity': 'warn',

			'svelte/require-each-key': 'error',

			'svelte/prefer-writable-derived': 'error',

			'no-fallthrough': ['error', { commentPattern: 'falls?\\s*through' }],

			'no-restricted-imports': ['error', { paths: [...iconImports, sonnerImport] }]
		}
	},
	{
		files: [...sonnerImporters, 'src/**/*.test.ts'],
		rules: { 'no-restricted-imports': ['error', { paths: iconImports }] }
	},
	{
		files: ['src/**/*.ts', 'src/**/*.svelte'],
		ignores: ['src/**/*.test.ts', 'src/**/test-support/**'],
		rules: {
			'no-restricted-syntax': ['error', ...restrictedSyntax, doubleAssertion, ...textBaseSyntax, ...stripeSyntax]
		}
	},
	{
		files: ['src/**/*.test-support.*'],
		rules: { 'no-restricted-syntax': ['error', ...restrictedSyntax, ...textBaseSyntax, ...stripeSyntax] }
	},
	{
		// Components in ui/ own their appearance, including the 16px input text.
		files: ['src/lib/components/ui/**/*.{ts,svelte}'],
		ignores: ['src/**/*.test.ts', 'src/**/test-support/**'],
		rules: { 'no-restricted-syntax': ['error', ...restrictedSyntax, doubleAssertion, ...stripeSyntax] }
	},
	{
		// Rows whose colored left stripe marks their state. Everything else restyles with Alert or Card.
		files: stripeAllowed,
		rules: { 'no-restricted-syntax': ['error', ...restrictedSyntax, doubleAssertion, ...textBaseSyntax] }
	},
	{
		files: ['src/routes/**/*.{ts,svelte}', 'src/features/**/*.{ts,svelte}'],
		ignores: ['src/**/*.test.ts', 'src/**/test-support/**'],
		rules: {
			'no-restricted-imports': [
				'error',
				{
					paths: [
						...iconImports,
						sonnerImport,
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
		files: ['.agents/**/*.workflow.js'],
		languageOptions: {
			globals: { agent: 'readonly', args: 'readonly', log: 'readonly', parallel: 'readonly', phase: 'readonly' }
		}
	},
	{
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
		// Vitest fails a test that does not await expect().resolves or .rejects. It does not notice an expect inside a
		// .then or .catch that nobody awaits, which can run after the test has passed or not at all.
		files: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
		plugins: { vitest },
		rules: { 'vitest/valid-expect-in-promise': 'error' }
	},
	{
		...typeChecked,
		rules: {
			'@typescript-eslint/no-floating-promises': 'error',
			'@typescript-eslint/no-unnecessary-type-assertion': 'error',
			'@typescript-eslint/switch-exhaustiveness-check': ['error', { considerDefaultExhaustiveForUnions: true }]
		}
	},
	ignores
);
