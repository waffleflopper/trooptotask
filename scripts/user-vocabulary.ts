// Finds the words users must not read ("Organization", "Evals", "MFA") inside string literals, template text and
// markup text. Identifiers, routes, SQL column lists, comments and console logs are not user-visible.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { parse } from 'svelte/compiler';

export interface VocabularyFinding {
	file: string;
	line: number;
	start: number;
	end: number;
	text: string;
}

const BANNED = /organi[sz]ations?|\bevals?\b|\bMFA\b/i;
const TEST_FILE = /\.(?:test|spec)\.ts$|\.test-support\.|(?:^|\/)tests?\//;

function* sourceFiles(directory: string, includeTests: boolean): Generator<string> {
	for (const entry of readdirSync(directory, { withFileTypes: true })) {
		const full = path.join(directory, entry.name);
		if (entry.isDirectory()) {
			if (entry.name !== 'node_modules' && entry.name !== '.svelte-kit') yield* sourceFiles(full, includeTests);
		} else if (/\.(?:svelte|ts)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
			if (includeTests || !TEST_FILE.test(full.split(path.sep).join('/'))) yield full;
		}
	}
}

/** True when the banned word survives once snake_case column names and `organizations(...)` embeds are removed. */
export function readsAsProse(text: string): boolean {
	if (/^\S*$/.test(text) && !/^(?:[A-Z][a-z]+|MFA)$/.test(text)) return false; // a bare lowercase token is a key or a value
	const withoutIdentifiers = text.replace(/\b\w*_\w*\b/g, '').replace(/organizations?[:(!]/gi, '');
	return BANNED.test(withoutIdentifiers);
}

function scanTypeScript(file: string, source: string, found: VocabularyFinding[], root: string) {
	const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
	const visit = (node: ts.Node) => {
		if (isConsoleCall(node)) return;
		const isText =
			ts.isStringLiteral(node) ||
			ts.isNoSubstitutionTemplateLiteral(node) ||
			ts.isTemplateHead(node) ||
			ts.isTemplateMiddle(node) ||
			ts.isTemplateTail(node);
		const isModuleSpecifier =
			isText &&
			(ts.isImportDeclaration(node.parent) || ts.isExportDeclaration(node.parent) || ts.isLiteralTypeNode(node.parent));
		if (isText && !isModuleSpecifier && readsAsProse(node.text)) {
			const start = node.getStart(sourceFile);
			if (!ignored(source, start)) found.push(finding(root, file, source, start, node.getEnd(), node.text));
		}
		ts.forEachChild(node, visit);
	};
	visit(sourceFile);
}

function isConsoleCall(node: ts.Node): boolean {
	return (
		ts.isCallExpression(node) &&
		ts.isPropertyAccessExpression(node.expression) &&
		ts.isIdentifier(node.expression.expression) &&
		node.expression.expression.text === 'console'
	);
}

type AstNode = { type?: string; start?: number; end?: number; data?: string; value?: unknown; [key: string]: unknown };

function scanSvelte(file: string, source: string, found: VocabularyFinding[], root: string) {
	const seen = new WeakSet<object>();
	const record = (node: AstNode, text: string) => {
		if (readsAsProse(text) && !ignored(source, node.start ?? 0)) {
			found.push(finding(root, file, source, node.start ?? 0, node.end ?? 0, text));
		}
	};
	const visit = (node: unknown) => {
		if (!node || typeof node !== 'object' || seen.has(node)) return;
		seen.add(node);
		if (Array.isArray(node)) return node.forEach(visit);
		const ast = node as AstNode;
		if (ast.type === 'ImportDeclaration' || ast.type === 'TSLiteralType') return;
		const callee = ast.type === 'CallExpression' ? (ast.callee as AstNode) : undefined;
		if (callee?.type === 'MemberExpression' && (callee.object as AstNode).name === 'console') return;
		if (ast.type === 'Text' && typeof ast.data === 'string') record(ast, ast.data);
		else if (ast.type === 'Literal' && typeof ast.value === 'string') record(ast, ast.value);
		else if (ast.type === 'TemplateElement') {
			const value = ast.value as { cooked?: string; raw: string };
			record(ast, value.cooked ?? value.raw);
		}
		for (const [key, child] of Object.entries(ast)) if (key !== 'parent' && key !== 'loc') visit(child);
	};
	visit(parse(source, { modern: true }));
}

const IGNORE_MARKER = 'user-vocabulary-ignore';

/** A literal the code must keep verbatim (text the database raises and the code compares) says so on the line above. */
function ignored(source: string, start: number): boolean {
	const lines = source.slice(0, start).split('\n');
	const here = lines[lines.length - 1] ?? '';
	const above = lines[lines.length - 2] ?? '';
	return here.includes(IGNORE_MARKER) || above.includes(IGNORE_MARKER);
}

function finding(root: string, file: string, source: string, start: number, end: number, text: string) {
	return {
		file: path.relative(root, file).split(path.sep).join('/'),
		line: source.slice(0, start).split('\n').length,
		start,
		end,
		text: text.replace(/\s+/g, ' ').trim()
	};
}

export function scanUserVocabulary(root: string, options: { includeTests?: boolean } = {}): VocabularyFinding[] {
	const found: VocabularyFinding[] = [];
	for (const file of sourceFiles(path.join(root, 'src'), options.includeTests ?? false)) {
		const source = readFileSync(file, 'utf8');
		(file.endsWith('.svelte') ? scanSvelte : scanTypeScript)(file, source, found, root);
	}
	return found;
}
