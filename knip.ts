import type { KnipConfig } from 'knip';

const scripts = /<script\b([^>]*)>([\s\S]*?)<\/script>/g;
const instanceExports = /^(\s*)export\s+(?=(?:async\s+)?(?:let|const|function|class)\b)/gm;
const markupImports = /\bimport\(\s*['"][^'"]+['"]\s*\)/g;
const markupReferences = /(?<![\w$.-])[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*/g;
const reserved = new Set(
	'await break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof let new null return static super switch this throw true try typeof var void while with yield'.split(
		' '
	)
);

function svelte(source: string): string {
	const code = [...source.matchAll(scripts)].map(([, attributes, body]) =>
		/\bmodule\b/.test(attributes) ? body : body.replace(instanceExports, '$1')
	);
	const markup = source.replace(scripts, '');
	const lazy = markup.match(markupImports) ?? [];
	const references = new Set(markup.match(markupReferences)?.filter((name) => !reserved.has(name.split('.')[0])));
	return [...code, ...lazy, `[${[...references].join(', ')}];`].join(';\n');
}

export default {
	entry: [
		'src/routes/**/+*.{ts,svelte}!',
		'src/hooks.{server,client}.ts!',
		'src/env.ts!',
		'scripts/**/*.{mjs,ts}',
		'vitest.db.config.ts'
	],
	project: ['src/**/*.{ts,svelte,css}!', 'scripts/**/*.{mjs,ts}'],
	paths: {
		'$lib/*': ['src/lib/*'],
		'$features/*': ['src/features/*']
	},
	ignore: ['src/lib/server/database.types.ts'],
	ignoreBinaries: ['python3', 'supabase'],
	ignoreDependencies: ['@supabase/auth-js', 'd3-scale'],
	ignoreUnresolved: [/^\$app\//, /^\$env\//],
	ignoreExportsUsedInFile: true,
	compilers: { svelte }
} satisfies KnipConfig;
