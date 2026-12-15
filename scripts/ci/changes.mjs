import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, globSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const prose = /^(?:README|AGENTS|CLAUDE|CONTEXT)\.md$|^docs\/.*\.md$/;
const databaseInput =
	/^(?:supabase\/|src\/lib\/server\/database\.types\.ts$|scripts\/(?:ci|demo-clinic)\/|\.depot\/|\.github\/workflows\/ci\.yml$|\.github\/actions\/install\/|package(?:-lock)?\.json$|\.nvmrc$|vite(?:st\.db)?\.config\.ts$)/;

const contractTest = /\.contract\.test\.ts$/;
const importSpecifier = /\b(?:import|export)\b[^'"]*?\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(?\s*['"]([^'"]+)['"]/g;
const lineComment = /^\s*(?:\/\/.*|\/\*[\s\S]*?\*\/)/gm;
const sourceRoots = { $lib: 'src/lib', $features: 'src/features' };

function resolveSource(root, from, specifier) {
	const [prefix, ...rest] = specifier.split('?')[0].split('/');
	const base =
		prefix in sourceRoots
			? path.join(sourceRoots[prefix], ...rest)
			: specifier.startsWith('.')
				? path.join(path.dirname(from), prefix, ...rest)
				: null;
	if (base === null) return null;
	const resolved = [
		base,
		`${base}.ts`,
		`${base}.js`,
		base.replace(/\.js$/, '.ts'),
		path.join(base, 'index.ts'),
		path.join(base, 'index.js')
	].find((candidate) => {
		const file = path.join(root, candidate);
		return existsSync(file) && statSync(file).isFile();
	});
	if (!resolved)
		throw new Error(`Cannot resolve ${specifier} from ${from}; teach filesReachedByDatabaseContracts this import`);
	return resolved;
}

export function filesReachedByDatabaseContracts(root, read = (file) => readFileSync(path.join(root, file), 'utf8')) {
	const reached = new Set();
	const pending = globSync('src/**/*.contract.test.ts', { cwd: root });
	while (pending.length) {
		const file = pending.pop();
		if (reached.has(file)) continue;
		reached.add(file);
		for (const [, from, bare] of read(file).replace(lineComment, '').matchAll(importSpecifier)) {
			const resolved = resolveSource(root, file, from ?? bare);
			if (resolved && !reached.has(resolved)) pending.push(resolved);
		}
	}
	return reached;
}

export function databaseCheck(file, contracts = new Set()) {
	if (databaseInput.test(file)) return 'full';
	return contractTest.test(file) || contracts.has(file) ? 'contracts' : null;
}

export function classifyChanges(files, full = false, contracts = new Set()) {
	return {
		application: full || files.some((file) => !prose.test(file)),
		database: full || files.some((file) => databaseCheck(file, contracts) !== null),
		documents: files.filter((file) => file.endsWith('.md'))
	};
}

function git(root, ...args) {
	return execFileSync('git', args, { cwd: root, encoding: 'utf8' });
}

export function changedFiles(root, base) {
	return [
		...new Set(
			(
				git(root, 'diff', '--name-only', '--no-renames', '-z', base, '--') +
				git(root, 'ls-files', '--others', '--exclude-standard', '-z')
			)
				.split('\0')
				.filter(Boolean)
		)
	];
}

export function selectScope(root, eventName, event, baseRef) {
	let base;
	const full = eventName !== 'pull_request';
	if (!full) {
		if (!event.pull_request?.base?.sha) throw new Error('Pull request base SHA is missing');
		base = git(root, 'merge-base', 'HEAD', event.pull_request.base.sha).trim();
	} else if (baseRef) {
		base = git(root, 'merge-base', 'HEAD', baseRef).trim();
	} else {
		const head = git(root, 'rev-parse', 'HEAD').trim();
		const main = git(root, 'rev-parse', 'origin/main').trim();
		base = head === main ? git(root, 'rev-parse', 'HEAD^').trim() : main;
	}
	const files = changedFiles(root, base);
	return { base, files, ...classifyChanges(files, full, filesReachedByDatabaseContracts(root)) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const root = process.cwd();
	const { values } = parseArgs({ options: { documents: { type: 'boolean' }, base: { type: 'string' } } });
	const event = process.env.GITHUB_EVENT_PATH ? JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')) : {};
	const scope = selectScope(root, process.env.GITHUB_EVENT_NAME, event, values.base);
	if (values.documents) {
		const documents = scope.documents.filter((file) => existsSync(path.join(root, file)));
		if (documents.length) {
			execFileSync('npm', ['exec', 'prettier', '--', '--ignore-path', '/dev/null', '--check', ...documents], {
				stdio: 'inherit'
			});
		}
		const linkedDocuments = [
			...new Set(git(root, 'ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', '*.md').split('\0'))
		].filter((file) => file && existsSync(path.join(root, file)));
		const { checkDocuments } = await import('./documents.mjs');
		const errors = checkDocuments(root, linkedDocuments);
		if (errors.length) throw new Error(errors.join('\n'));
		git(root, 'diff', '--check', scope.base, '--');
		console.log(
			`Documentation checks passed (${documents.length} changed Markdown files formatted; ${linkedDocuments.length} documents checked for links).`
		);
	} else {
		console.log(JSON.stringify(scope, null, 2));
		if (process.env.GITHUB_OUTPUT) {
			appendFileSync(process.env.GITHUB_OUTPUT, `application=${scope.application}\ndatabase=${scope.database}\n`);
		}
	}
}
