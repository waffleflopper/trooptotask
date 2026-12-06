import type { KnipConfig } from 'knip';
import { parse } from 'svelte/compiler';

const instanceExports = /^(\s*)export\s+(?=(?:async\s+)?(?:let|const|function|class)\b)/gm;
const namedDirectives = new Set(['UseDirective', 'TransitionDirective', 'AnimateDirective']);

interface Node {
	type?: string;
	[key: string]: unknown;
}

function dotted(node: Node): string | null {
	if (node.type === 'Identifier') return node.name as string;
	if (node.type !== 'MemberExpression' || node.computed) return null;
	const object = dotted(node.object as Node);
	return object && `${object}.${(node.property as Node).name}`;
}

function markupReferences(fragment: unknown): string[] {
	const references = new Set<string>();
	const visit = (value: unknown): void => {
		if (Array.isArray(value)) return value.forEach(visit);
		if (!value || typeof value !== 'object') return;
		const node = value as Node;
		const name = node.type === 'Component' || namedDirectives.has(node.type ?? '') ? node.name : dotted(node);
		if (typeof name === 'string') references.add(name);
		if (node.type === 'ImportExpression') references.add(`import(${JSON.stringify((node.source as Node).value)})`);
		for (const key in node) if (key !== 'parent') visit(node[key]);
	};
	visit(fragment);
	return [...references];
}

function svelte(source: string): string {
	const ast = parse(source, { modern: true });
	const script = (block: typeof ast.instance) => source.slice(block?.content.start ?? 0, block?.content.end ?? 0);
	const instance = script(ast.instance).replace(instanceExports, '$1');
	return [script(ast.module), instance, `[${markupReferences([ast.fragment, ast.options]).join(', ')}];`].join(';\n');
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
