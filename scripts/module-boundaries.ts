import { readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { scanRepository } from './module-imports.ts';
import { checkUiFoundation } from './ui-foundation.ts';

type Owner = { roots: string[] };
type Manifest = {
	owners: Record<string, Owner>;
	dependencies: Record<string, string[]>;
	publicRoots: Record<string, string[]>;
	publicFiles: Record<string, string[]>;
};
type Edge = { from: string; to?: string; classification: string; specifier: string };
type Graph = {
	sourcePaths: string[];
	edges: Edge[];
	failures: { file: string; message: string }[];
	contents: Record<string, string>;
};
type Violation = { kind: string; file: string; message: string };
const NODE_BUILTINS = new Set(builtinModules);
const RUNTIME_PACKAGES = new Set(
	Object.keys(
		(
			JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
				dependencies?: Record<string, string>;
			}
		).dependencies ?? {}
	)
);
const WEB_PACKAGES = [
	'svelte-sonner',
	'@lucide/svelte',
	'bits-ui',
	'layerchart',
	'@fontsource/',
	'devalue',
	'tw-animate-css',
	'tailwindcss',
	'@tailwindcss/',
	'exceljs',
	'jspdf',
	'jspdf-autotable'
];
const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;
const TEST_SUPPORT = /(?:^|\/)test-support\/|\.test-support\.[^/]+$/;
const ROUTE_MODULE = /^src\/routes\/(?:.*\/)?\+[^/]+$/;
const STYLESHEET = /\.(?:css|less|sass|scss|styl|stylus|pcss|postcss|sss)(?:[?#].*)?$/;
const PORTABLE_WEB_GLOBALS = new Set([
	'structuredClone',
	'URL',
	'URLSearchParams',
	'TextEncoder',
	'TextDecoder',
	'atob',
	'btoa'
]);

function ownsFile(root: string, file: string): boolean {
	return root.endsWith('/') ? file.startsWith(root) : file === root;
}

function matchingOwners(file: string, manifest: Manifest): string[] {
	let longest = -1;
	let owners: string[] = [];
	for (const [owner, declaration] of Object.entries(manifest.owners)) {
		for (const root of declaration.roots) {
			if (!ownsFile(root, file) || root.length < longest) continue;
			if (root.length > longest) owners = [];
			longest = root.length;
			if (!owners.includes(owner)) owners.push(owner);
		}
	}
	return owners;
}

function isTestSupport(file: string): boolean {
	return TEST_SUPPORT.test(file) && !ROUTE_MODULE.test(file);
}

function isTestCode(file: string): boolean {
	return TEST_FILE.test(file) || isTestSupport(file);
}

function checkModuleBoundaries(graph: Graph, manifest: Manifest): Violation[] {
	const violations: Violation[] = [];
	const ownerIds = Object.keys(manifest.owners);
	const knownOwners = new Set(ownerIds);
	const add = (kind: string, file: string, message: string) => violations.push({ kind, file, message });

	for (const failure of graph.failures) add('source-graph', failure.file, failure.message);
	for (const owner of ownerIds) {
		if (!manifest.dependencies[owner]) {
			add('manifest', owner, 'Missing dependency declaration');
			continue;
		}
		for (const dependency of manifest.dependencies[owner]) {
			if (!knownOwners.has(dependency) || dependency === owner) {
				add('manifest', owner, `Invalid dependency: ${dependency}`);
			}
		}
	}
	for (const owner of Object.keys(manifest.dependencies)) {
		if (!knownOwners.has(owner)) add('manifest', owner, 'Dependency owner is not declared');
	}

	const declaredCycles = cycles(
		ownerIds,
		ownerIds.flatMap((from) => (manifest.dependencies[from] ?? []).map((to) => ({ from, to })))
	);
	for (const cycle of declaredCycles) {
		add('declared-cycle', cycle[0], `Strongly connected owners: ${cycle.join(', ')}`);
	}

	function ownerOf(file: string): string | undefined {
		const matches = matchingOwners(file, manifest);
		if (matches.length !== 1) {
			add('ownership', file, matches.length ? `Duplicate owners: ${matches.join(', ')}` : 'Missing owner');
			return undefined;
		}
		return matches[0];
	}

	const sourceOwners = new Map(graph.sourcePaths.map((file) => [file, ownerOf(file)]));
	const targets = [...new Set(graph.edges.filter((edge) => edge.classification === 'local').map((edge) => edge.to!))];
	const targetOwners = new Map(targets.map((file) => [file, sourceOwners.get(file) ?? ownerOf(file)]));
	const knownFiles = new Set([...graph.sourcePaths, ...targets]);
	for (const [owner, declaration] of Object.entries(manifest.owners)) {
		for (const root of declaration.roots) {
			if (![...knownFiles].some((file) => ownsFile(root, file))) {
				add('manifest', root, `Empty owner root for ${owner}`);
			}
		}
		for (const file of manifest.publicFiles[owner] ?? []) {
			if (!knownFiles.has(file) || (targetOwners.get(file) !== owner && sourceOwners.get(file) !== owner)) {
				add('manifest', file, `Invalid public file for ${owner}`);
			}
		}
	}

	const actualDependencies: { from: string; to: string }[] = [];
	for (const edge of graph.edges) {
		if (edge.classification !== 'local' || !edge.to) continue;
		if (isTestCode(edge.to) && !isTestCode(edge.from)) {
			add('test-support', edge.from, `Production source imports test code: ${edge.specifier} (${edge.to})`);
		}
		if (isTestSupport(edge.to)) continue;
		const from = sourceOwners.get(edge.from);
		const to = targetOwners.get(edge.to);
		if (!from || !to || from === to) continue;
		actualDependencies.push({ from, to });
		if (!(manifest.dependencies[from] ?? []).includes(to)) {
			add('undeclared', edge.from, `${from} → ${to}: ${edge.specifier} (${edge.to})`);
		}
		if (!isPublic(edge.to, to, manifest)) {
			add('private', edge.from, `${from} → ${to}: ${edge.specifier} (${edge.to})`);
		}
	}
	for (const cycle of cycles(ownerIds, actualDependencies)) {
		add('current-cycle', cycle[0], `Strongly connected owners: ${cycle.join(', ')}`);
	}
	const sourcePathSet = new Set(graph.sourcePaths);
	const fileDependencies = graph.edges
		.filter((edge) => edge.classification === 'local' && edge.to && sourcePathSet.has(edge.to))
		.map((edge) => ({ from: edge.from, to: edge.to! }));
	for (const cycle of cycles(graph.sourcePaths, fileDependencies)) {
		add('source-cycle', cycle[0], `Strongly connected files: ${cycle.join(', ')}`);
	}
	violations.push(...checkPrivilegeBoundaries(graph));
	for (const finding of checkUiFoundation(graph)) add(finding.kind, finding.file, finding.message);
	return violations.sort(
		(left, right) =>
			left.file.localeCompare(right.file) ||
			left.kind.localeCompare(right.kind) ||
			left.message.localeCompare(right.message)
	);
}

function isServerOnly(file: string): boolean {
	return (
		file.startsWith('src/lib/server/') ||
		/\.server\.[^/]+$/.test(file) ||
		/^src\/routes\/(?:.*\/)?\+server\.[jt]s$/.test(file)
	);
}

function isSvelte(file: string): boolean {
	return /\.svelte(?:\.[jt]s)?$/.test(file);
}

function isPortablePackage(specifier: string): boolean {
	const name = specifier.split('/', specifier.startsWith('@') ? 2 : 1).join('/');
	return (
		!STYLESHEET.test(specifier) &&
		RUNTIME_PACKAGES.has(name) &&
		!WEB_PACKAGES.some((web) => (web.endsWith('/') ? name.startsWith(web) : name === web))
	);
}

function isWebEntry(file: string): boolean {
	return (
		isSvelte(file) ||
		/^src\/hooks(?:\.client)?\.[jt]s$/.test(file) ||
		/^src\/params\/[^/.]+\.[jt]s$/.test(file) ||
		/^src\/routes\/(?:.*\/)?\+(?:page|layout)\.[jt]s$/.test(file) ||
		/^src\/features\/[^/]+\/index\.[jt]s$/.test(file)
	);
}

function isPortableEntry(file: string): boolean {
	return /^src\/features\/[^/]+\/contracts\.[jt]s$/.test(file);
}

function portableGlobals(contents: Map<string, string>): Map<string, string[]> {
	const options: ts.CompilerOptions = {
		target: ts.ScriptTarget.ESNext,
		lib: ['lib.esnext.d.ts', 'lib.dom.d.ts'],
		types: [],
		noResolve: true,
		allowJs: true,
		moduleDetection: ts.ModuleDetectionKind.Force
	};
	const host = ts.createCompilerHost(options);
	const getSourceFile = host.getSourceFile.bind(host);
	const sources = new Map([...contents].map(([file, content]) => [path.resolve(file), content]));
	host.getSourceFile = (file, languageVersion, onError, shouldCreateNewSourceFile) => {
		const content = sources.get(path.resolve(file));
		return content === undefined
			? getSourceFile(file, languageVersion, onError, shouldCreateNewSourceFile)
			: ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true);
	};
	const program = ts.createProgram([...contents.keys()], options, host);
	const checker = program.getTypeChecker();
	const allowed = (symbol: ts.Symbol | undefined): boolean => {
		// TypeScript synthesizes these language bindings without library declarations.
		if (symbol && (symbol.name === 'undefined' || symbol.name === 'arguments')) return true;
		const declarations = symbol?.getDeclarations();
		return (
			!!declarations?.length &&
			declarations.every((declaration) => {
				const source = declaration.getSourceFile();
				if (sources.has(path.resolve(source.fileName))) return true;
				if (!program.isSourceFileDefaultLibrary(source)) return false;
				return /^lib\.es.*\.d\.ts$/.test(path.basename(source.fileName)) || PORTABLE_WEB_GLOBALS.has(symbol!.name);
			})
		);
	};
	const result = new Map<string, string[]>();
	for (const file of contents.keys()) {
		const found = new Set<string>();
		const source = program.getSourceFile(file)!;
		function visit(node: ts.Node) {
			if (ts.isIdentifier(node)) {
				const parent = node.parent;
				const symbol =
					ts.isShorthandPropertyAssignment(parent) && parent.name === node
						? checker.getShorthandAssignmentValueSymbol(parent)
						: checker.getSymbolAtLocation(node);
				const local = symbol?.declarations?.some((declaration) =>
					sources.has(path.resolve(declaration.getSourceFile().fileName))
				);
				if (node.text === 'globalThis' && !local) {
					const member =
						ts.isPropertyAccessExpression(parent) && parent.expression === node
							? parent.name.text
							: ts.isElementAccessExpression(parent) &&
								  parent.expression === node &&
								  ts.isStringLiteral(parent.argumentExpression)
								? parent.argumentExpression.text
								: undefined;
					if (!member) found.add('globalThis alias or computed access');
					else if (!allowed(checker.getTypeAtLocation(node).getProperty(member))) found.add(`globalThis.${member}`);
				} else {
					const memberName =
						(ts.isPropertyAccessExpression(parent) && parent.name === node) ||
						(ts.isQualifiedName(parent) && parent.right === node) ||
						((ts.isPropertyAssignment(parent) ||
							ts.isPropertySignature(parent) ||
							ts.isMethodSignature(parent) ||
							ts.isMethodDeclaration(parent) ||
							ts.isPropertyDeclaration(parent)) &&
							parent.name === node) ||
						((ts.isBindingElement(parent) || ts.isImportSpecifier(parent)) && parent.propertyName === node) ||
						(ts.isExportSpecifier(parent) &&
							parent.propertyName === node &&
							ts.isExportDeclaration(parent.parent.parent) &&
							!!parent.parent.parent.moduleSpecifier) ||
						(ts.isNamedTupleMember(parent) && parent.name === node) ||
						(ts.isTypeReferenceNode(parent) &&
							node.text === 'const' &&
							(ts.isAsExpression(parent.parent) || ts.isTypeAssertionExpression(parent.parent)) &&
							parent.parent.type === parent) ||
						((ts.isLabeledStatement(parent) || ts.isBreakStatement(parent) || ts.isContinueStatement(parent)) &&
							parent.label === node);
					if (!memberName && !allowed(symbol)) found.add(node.text);
				}
			}
			ts.forEachChild(node, visit);
		}
		visit(source);
		result.set(file, [...found].sort());
	}
	return result;
}

function checkPrivilegeBoundaries(graph: Graph): Violation[] {
	const result: Violation[] = [];
	const adjacency = new Map(graph.sourcePaths.map((file) => [file, [] as Edge[]]));
	for (const edge of graph.edges) adjacency.get(edge.from)?.push(edge);
	const seen = new Set<string>();
	const portableOrigins = new Map<string, Set<string>>();
	const report = (kind: string, file: string, message: string) => {
		const key = `${kind}:${file}:${message}`;
		if (seen.has(key)) return;
		seen.add(key);
		result.push({ kind, file, message });
	};
	for (const file of graph.sourcePaths) {
		if (/^src\/features\/[^/]+\/server\//.test(file) && !isServerOnly(file)) {
			report('server-placement', file, 'Feature server file lacks SvelteKit-recognized server-only placement');
		}
	}
	for (const root of graph.sourcePaths) {
		const portable = isPortableEntry(root);
		if (!portable && !isWebEntry(root)) continue;
		const visited = new Set<string>();
		const pending = [root];
		while (pending.length) {
			const file = pending.pop()!;
			if (visited.has(file)) continue;
			visited.add(file);
			if (portable) {
				if (!portableOrigins.has(file)) portableOrigins.set(file, new Set());
				portableOrigins.get(file)!.add(root);
			}
			for (const edge of adjacency.get(file) ?? []) {
				const target = edge.to;
				const specifier = edge.specifier;
				const privileged =
					(target && (isServerOnly(target) || /^src\/features\/[^/]+\/server\//.test(target))) ||
					/^\$env\/(?:static|dynamic)\/private$/.test(specifier) ||
					/^(?:node:|\$app\/server$|@sveltejs\/kit\/node)/.test(specifier) ||
					NODE_BUILTINS.has(specifier);
				const nonportable =
					privileged ||
					(target
						? isSvelte(target) ||
							!/\.(?:[cm]?[jt]sx?|json)$/.test(target) ||
							target.startsWith('src/routes/') ||
							target.startsWith('src/lib/components/') ||
							/database\.types\.[jt]s$/.test(target)
						: edge.classification === 'external' && !isPortablePackage(specifier)) ||
					/^(?:\$app\/|\$env\/|\$service-worker$|@supabase\/|@sveltejs\/|@vercel\/)/.test(specifier);
				if (portable ? nonportable : privileged) {
					report(
						portable ? 'portable-leak' : 'web-privilege',
						file,
						`${specifier}${target ? ` (${target})` : ''} reached from ${root}`
					);
					continue;
				}
				if (target && adjacency.has(target)) pending.push(target);
			}
		}
	}
	if (portableOrigins.size) {
		const globals = portableGlobals(
			new Map([...portableOrigins.keys()].map((file) => [file, graph.contents[file] ?? '']))
		);
		for (const [file, names] of globals) {
			for (const root of portableOrigins.get(file)!) {
				for (const name of names) report('portable-global', file, `Browser global ${name} reached from ${root}`);
			}
		}
	}
	return result;
}

function isPublic(file: string, owner: string, manifest: Manifest): boolean {
	if (TEST_FILE.test(file)) return false;
	return (
		(manifest.publicFiles[owner] ?? []).includes(file) ||
		(manifest.publicRoots[owner] ?? []).some((root) => file.startsWith(root))
	);
}

function cycles(nodes: string[], edges: { from: string; to: string }[]): string[][] {
	const adjacency = new Map(nodes.map((node) => [node, new Set<string>()]));
	for (const { from, to } of edges) adjacency.get(from)?.add(to);
	const indices = new Map<string, number>();
	const lowLinks = new Map<string, number>();
	let nextIndex = 0;
	const stack: string[] = [];
	const onStack = new Set<string>();
	const result: string[][] = [];
	function visit(node: string) {
		indices.set(node, nextIndex);
		lowLinks.set(node, nextIndex++);
		stack.push(node);
		onStack.add(node);
		for (const next of adjacency.get(node) ?? []) {
			if (!indices.has(next)) {
				visit(next);
				lowLinks.set(node, Math.min(lowLinks.get(node)!, lowLinks.get(next)!));
			} else if (onStack.has(next)) {
				lowLinks.set(node, Math.min(lowLinks.get(node)!, indices.get(next)!));
			}
		}
		if (lowLinks.get(node) !== indices.get(node)) return;
		const component: string[] = [];
		let member;
		do {
			member = stack.pop()!;
			onStack.delete(member);
			component.push(member);
		} while (member !== node);
		if (component.length > 1 || adjacency.get(node)?.has(node)) result.push(component.sort());
	}
	for (const node of nodes) if (!indices.has(node)) visit(node);
	return result;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
	const manifest = JSON.parse(readFileSync('scripts/module-boundaries.json', 'utf8')) as Manifest;
	const graph = scanRepository(process.cwd());
	const violations = checkModuleBoundaries(graph, manifest);
	for (const issue of violations) {
		console.error(`${issue.kind}: ${issue.file}: ${issue.message}`);
	}
	console.log(`${graph.sourcePaths.length} source modules; ${violations.length} boundary violations`);
	if (violations.length) process.exitCode = 1;
}

export { checkModuleBoundaries };
export type { Manifest, Violation };
