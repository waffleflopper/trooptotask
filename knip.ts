import type { KnipConfig } from 'knip';

const scripts = /<script\b([^>]*)>([\s\S]*?)<\/script>/g;
const instanceExports = /^(\s*)export\s+(?=(?:async\s+)?(?:let|const|function|class)\b)/gm;
const styles = /<style\b[^>]*>[\s\S]*?<\/style>|<!--[\s\S]*?-->/g;
const markupImports = /\bimport\(\s*['"][^'"]+['"]\s*\)/g;
const componentTags = /<([A-Z][\w$]*(?:\.[\w$]+)*|[a-z][\w$]*(?:\.[\w$]+)+)/g;
const directiveNames = /\b(?:use|transition|in|out|animate|bind|class|style):([A-Za-z_$][\w$]*)/g;
const identifiers = /(?<![\w$.])[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*/g;
const reserved = new Set(
	'await break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof let new null return static super switch this throw true try typeof var void while with yield'.split(
		' '
	)
);

function expressions(markup: string): string[] {
	const found: string[] = [];
	let depth = 0;
	let start = 0;
	for (let index = 0; index < markup.length; index++) {
		if (markup[index] === '{' && depth++ === 0) start = index + 1;
		else if (markup[index] === '}' && depth > 0 && --depth === 0) found.push(markup.slice(start, index));
	}
	return found;
}

function svelte(source: string): string {
	const code = [...source.matchAll(scripts)].map(([, attributes, body]) =>
		/\bmodule\b/.test(attributes) ? body : body.replace(instanceExports, '$1')
	);
	const markup = source.replace(scripts, '').replace(styles, '');
	const lazy = markup.match(markupImports) ?? [];
	const references = new Set([
		...expressions(markup).flatMap((expression) => expression.match(identifiers) ?? []),
		...[...markup.matchAll(componentTags), ...markup.matchAll(directiveNames)].map(([, name]) => name)
	]);
	const used = [...references].filter((name) => !reserved.has(name.split('.')[0]));
	return [...code, ...lazy, `[${used.join(', ')}];`].join(';\n');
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
	ignoreUnresolved: [/^\$app\//, /^\$env\//],
	ignoreExportsUsedInFile: true,
	compilers: { svelte }
} satisfies KnipConfig;
