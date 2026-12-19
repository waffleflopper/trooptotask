import { execFile } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { changedFiles, classifyChanges } from './ci/changes.mjs';
import { checkDocuments } from './ci/documents.mjs';

const help = `Fast feedback on the files an agent changed. Reuses the repository's own checks and verification planner.

Usage: npm run --silent agent:check -- [PATH ...] [--json]
       npm run --silent agent:check -- --handoff [--base REF] [--json]

Edit mode (default)
  Checks the named paths, or every uncommitted and untracked change when none are named. Runs Prettier, ESLint with
  eslint.config.js and eslint.design.config.js, the governance check, and Markdown link checks. The type-aware rules in
  eslint.audit.config.js report as advisory, and only on lines changed since HEAD. About 4 seconds for TypeScript or
  Svelte, set by the type-aware lint and the governance check; Markdown alone takes well under a second.

Handoff mode (--handoff)
  Checks every file changed since the merge base of REF (default origin/main) and HEAD, including uncommitted and
  untracked files, with the edit-mode checks plus: unused files, exports and dependencies (npm run knip), new copy-paste
  duplication (npm run duplication), the changed test files and the invariant tests the verification planner selects,
  and the importers of files whose exports changed or that were deleted, including those that reach them through a barrel. Then lists the journeys and checks it did not run, from
  npm run verify:app -- plan --base REF. About 6 seconds plus the selected tests.

Results
  FAIL       npm run gate or CI would reject it. Fix it.
  ADVISORY   a lead to read, not enforced: an unchecked cast, a copied block, callers of a changed export.
  UNAVAILABLE a check could not run, so nothing is known about it. Run its command yourself.
  REQUIRED   not run by agent:check. npm run gate and npm run build are always required before handoff, and a planned
             journey is planned, not verified.

Exit 0 when every check ran and none failed, 1 when a check failed, 2 when a check was unavailable or the arguments or
base ref are invalid. It never edits files, and it never starts a browser, a database, a build or the full test suite.`;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const execute = promisify(execFile);
const lintable = /\.(?:[cm]?js|ts|svelte)$/;
const testFile = /\.test\.ts$/;
const databaseTest = /\.contract\.test\.ts$/;
const sourceFile = /^src\/.+\.(?:ts|js|svelte)$/;
const shown = 20;

async function run(command, args) {
	try {
		const { stdout, stderr } = await execute(command, args, { cwd: root, maxBuffer: 64 * 1024 * 1024 });
		return { code: 0, stdout, stderr };
	} catch (error) {
		if (typeof error.code !== 'number') throw error;
		return { code: error.code, stdout: error.stdout, stderr: error.stderr };
	}
}

async function git(...args) {
	const { code, stdout, stderr } = await run('git', ['-c', 'core.quotePath=false', ...args]);
	if (code !== 0) throw new Error(`git ${args[0]} failed: ${stderr.trim()}`);
	return stdout;
}

const gitPaths = async (command, ...args) => (await git(command, '-z', ...args)).split('\0').filter(Boolean);

// Git ends a header path that contains a space with a tab, and quotes one with special characters.
function headerPath(raw) {
	const name = raw.endsWith('\t') ? raw.slice(0, -1) : raw;
	const unquoted = name.startsWith('"') ? JSON.parse(name) : name;
	return unquoted.startsWith('b/') ? unquoted.slice(2) : unquoted;
}

// Lines added or changed per file in a `git diff -U0`.
export function parseDiff(text) {
	const files = new Map();
	let current = null;
	let header = false;
	for (const line of text.split('\n')) {
		if (line.startsWith('diff --git ')) {
			header = true;
			current = null;
		} else if (header && line.startsWith('+++ ')) {
			current = line === '+++ /dev/null' ? null : new Set();
			if (current) files.set(headerPath(line.slice(4)), current);
		} else if (line.startsWith('@@')) {
			header = false;
			const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
			if (current && hunk) for (let n = 0; n < Number(hunk[2] ?? 1); n++) current.add(Number(hunk[1]) + n);
		}
	}
	return files;
}

// The tokens of a declaration joined by single spaces: layout and comments drop out, literal text stays exact.
function tokens(ts, text) {
	const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, text);
	const out = [];
	const templates = [];
	let depth = 0;
	let previous = null;
	const operand = new Set([
		ts.SyntaxKind.Identifier,
		ts.SyntaxKind.NumericLiteral,
		ts.SyntaxKind.StringLiteral,
		ts.SyntaxKind.CloseParenToken,
		ts.SyntaxKind.CloseBracketToken,
		ts.SyntaxKind.CloseBraceToken,
		ts.SyntaxKind.TemplateTail,
		ts.SyntaxKind.NoSubstitutionTemplateLiteral
	]);
	for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
		if (kind === ts.SyntaxKind.OpenBraceToken) depth++;
		else if (kind === ts.SyntaxKind.CloseBraceToken && templates.at(-1) === depth) {
			kind = scanner.reScanTemplateToken(false);
			if (kind === ts.SyntaxKind.TemplateTail) templates.pop();
		} else if (kind === ts.SyntaxKind.CloseBraceToken) depth--;
		else if ((kind === ts.SyntaxKind.SlashToken || kind === ts.SyntaxKind.SlashEqualsToken) && !operand.has(previous))
			kind = scanner.reScanSlashToken();
		if (kind === ts.SyntaxKind.TemplateHead) templates.push(depth);
		previous = kind;
		out.push(scanner.getTokenText());
	}
	return out.join(' ');
}

// The signature of each exported declaration, or Svelte prop declaration, keyed by name. Comments are left out, and so
// are the bodies of functions that declare their return type, so only a change callers can see alters it.
export function exportedApi(ts, file, text) {
	const scripts = file.endsWith('.svelte')
		? [...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((match) => match[1])
		: [text];
	const printer = ts.createPrinter({ removeComments: true });
	const hollow = (context) => (node) => {
		// Importers see an inferred return type, so a body counts unless the function declares its return type.
		// A constructor or a setter has no return type to infer.
		const inferred = (owner) =>
			!owner.type && !ts.isConstructorDeclaration(owner) && !ts.isSetAccessorDeclaration(owner);
		const visit = (child) => {
			const owner = child.parent;
			if (!owner || !ts.isFunctionLike(owner) || owner.body !== child) return ts.visitEachChild(child, visit, context);
			return inferred(owner) ? child : ts.factory.createBlock([]);
		};
		return ts.visitNode(node, visit);
	};
	const api = new Map();
	for (const script of scripts) {
		const source = ts.createSourceFile('api.ts', script, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
		const local = new Set();
		for (const statement of source.statements) {
			if (ts.isExportDeclaration(statement) && !statement.moduleSpecifier && statement.exportClause)
				for (const element of statement.exportClause.elements) local.add((element.propertyName ?? element.name).text);
			if (ts.isExportAssignment(statement) && ts.isIdentifier(statement.expression))
				local.add(statement.expression.text);
		}
		for (const statement of source.statements) {
			const names = ts.isVariableStatement(statement)
				? statement.declarationList.declarations.map((declaration) => declaration.name.getText(source))
				: ts.isExportAssignment(statement)
					? ['default']
					: ts.isExportDeclaration(statement)
						? [statement.moduleSpecifier ? `exports from ${statement.moduleSpecifier.getText(source)}` : 'export list']
						: statement.name
							? [statement.name.getText(source)]
							: [];
			const exported =
				ts.isExportAssignment(statement) ||
				ts.isExportDeclaration(statement) ||
				ts.getModifiers?.(statement)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) ||
				names.some((name) => local.has(name));
			const props =
				file.endsWith('.svelte') && (/\$props\(/.test(statement.getText(source)) || /Props$/.test(names[0] ?? ''));
			if (!exported && !props) continue;
			const [hollowed] = ts.transform(statement, [hollow]).transformed;
			const key = props && !exported ? `props ${names.join(',')}` : names.join(',') || 'default';
			const signature = tokens(ts, printer.printNode(ts.EmitHint.Unspecified, hollowed, source));
			api.set(key, api.has(key) ? `${api.get(key)}\n${signature}` : signature);
		}
	}
	return api;
}

export function changedExports(before, after) {
	return [...new Set([...before.keys(), ...after.keys()])]
		.filter((name) => before.get(name) !== after.get(name))
		.sort();
}

export function outcome(checks) {
	const findings = checks.flatMap((check) => check.findings);
	if (findings.some((finding) => finding.severity === 'error')) return { status: 'fail', exit: 1 };
	if (checks.some((check) => check.status === 'unavailable')) return { status: 'blocked', exit: 2 };
	return { status: findings.length ? 'advisory' : 'pass', exit: 0 };
}

async function check(id, command, body) {
	const start = performance.now();
	let result;
	try {
		result = { findings: await body() };
	} catch (error) {
		result = { findings: [], reason: error instanceof Error ? error.message : String(error) };
	}
	const { findings } = result;
	const status =
		'reason' in result
			? 'unavailable'
			: findings.some((finding) => finding.severity === 'error')
				? 'fail'
				: findings.length
					? 'advisory'
					: 'pass';
	return { id, status, command, ms: Math.round(performance.now() - start), ...result };
}

function prettier(files, ignoreArgs = []) {
	const command = ['npx prettier --check', ...ignoreArgs, '-- <files>'].join(' ');
	return check(files.some((file) => file.endsWith('.md')) ? 'markdown-format' : 'prettier', command, async () => {
		const bin = require.resolve('prettier/bin/prettier.cjs');
		const { code, stdout, stderr } = await run(process.execPath, [
			bin,
			'--list-different',
			'--ignore-unknown',
			...ignoreArgs,
			'--',
			...files
		]);
		if (code > 1) throw new Error(stderr.trim() || `prettier exited ${code}`);
		return stdout
			.split('\n')
			.filter(Boolean)
			.map((file) => ({
				severity: 'error',
				path: file,
				message: 'Not formatted with Prettier.',
				fix: `npx prettier --write '${file}'`
			}));
	});
}

let synced;
const svelteKitTypes = () => (synced ??= syncSvelteKit());

async function syncSvelteKit() {
	if (existsSync(path.join(root, '.svelte-kit/types'))) return;
	const { code, stderr } = await run(process.execPath, [
		path.join(root, 'node_modules/@sveltejs/kit/svelte-kit.js'),
		'sync'
	]);
	if (code !== 0) throw new Error(`svelte-kit sync failed: ${stderr.trim()}`);
}

// One process for all three configs, so the type-aware ones share a TypeScript program.
function eslint(files, changed) {
	return check('eslint', 'npx eslint <files> && npx eslint --config eslint.design.config.js <files>', async () => {
		await svelteKitTypes();
		const { ESLint } = await import('eslint');
		const lint = (config) =>
			new ESLint({ cwd: root, overrideConfigFile: config, warnIgnored: false }).lintFiles(
				files.map((file) => path.join(root, file))
			);
		const reports = await Promise.all([
			lint('eslint.config.js'),
			lint('eslint.design.config.js'),
			lint('eslint.audit.config.js')
		]);
		const findings = new Map();
		reports.forEach((results, index) => {
			const audit = index === 2;
			for (const result of results) {
				const file = path.relative(root, result.filePath).split(path.sep).join('/');
				for (const message of result.messages) {
					const key = `${file}:${message.line}:${message.column}:${message.ruleId}`;
					const lines = changed.get(file);
					if (audit && !message.fatal && lines && !lines.has(message.line)) continue;
					const severity = audit || message.severity < 2 ? 'advisory' : 'error';
					// The configs overlap, and the design config ignores inline overrides: keep the strictest report.
					if (findings.has(key) && (findings.get(key).severity === 'error' || severity !== 'error')) continue;
					findings.set(key, {
						severity,
						path: file,
						line: message.line,
						column: message.column,
						rule: message.ruleId ?? 'parse',
						message: message.message,
						...(audit
							? {
									fix: 'Not enforced by npm run lint. Narrow the value where it enters with a parser or guard, or keep the cast and say why in review.'
								}
							: {})
					});
				}
			}
		});
		return [...findings.values()];
	});
}

// Knip has no per-file mode and reads code, configs and workflows, so handoff runs it on the whole tree for every change.
// A clean base reports nothing, so each finding is new.
// Knip follows a symlinked node_modules out of the checkout and then reports nearly every file as unused.
export function symlinkedModules(directory) {
	const modules = path.join(directory, 'node_modules');
	return lstatSync(modules, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
}

function knip() {
	return check('knip', 'npm run knip', async () => {
		if (symlinkedModules(root))
			throw new Error(
				'node_modules is a symlink, so knip would report unused files that are used. Run npm ci in this checkout, or link each package as .githooks/pre-commit does.'
			);
		await svelteKitTypes();
		const { code, stdout, stderr } = await run(process.execPath, [
			path.join(root, 'node_modules/knip/bin/knip.js'),
			'--no-progress',
			'--reporter',
			'json'
		]);
		if (code > 1) throw new Error(stderr.trim().split('\n').slice(-3).join('\n') || `knip exited ${code}`);
		const report = JSON.parse(stdout);
		const unused = report.files.map((file) => ({ severity: 'error', path: file, message: 'Unused file.' }));
		const issues = report.issues.flatMap(({ file, ...kinds }) =>
			Object.entries(kinds).flatMap(([kind, found]) =>
				(Array.isArray(found) ? found : Object.values(found).flat()).map((item) => {
					const group = [item].flat();
					return {
						severity: 'error',
						path: file,
						line: group[0].line,
						message: `Unused or unlisted (${kind}): ${group.map(({ name }) => name).join(', ')}.`,
						fix: 'Remove it, use it, or fix the import. Do not add a knip ignore.'
					};
				})
			)
		);
		return [...unused, ...issues];
	});
}

function governance() {
	return check('governance', 'npm run governance:check', async () => {
		const { code, stdout, stderr } = await run(process.execPath, ['scripts/check-governance.mjs']);
		if (code === 0) return [];
		const issues = stderr
			.split('\n')
			.filter((line) => line.startsWith('- '))
			.map((line) => ({ severity: 'error', message: line.slice(2) }));
		if (code !== 1 || !issues.length) throw new Error((stderr || stdout).trim() || `exited ${code}`);
		return issues;
	});
}

function documentLinks() {
	return check('markdown-links', 'npm run check:docs', async () => {
		const documents = await gitPaths('ls-files', '--cached', '--others', '--exclude-standard', '--', '*.md');
		return checkDocuments(
			root,
			documents.filter((file) => existsSync(path.join(root, file)))
		).map((error) => ({ severity: 'error', path: error.split(': ')[0], message: error }));
	});
}

function duplication(base) {
	return check('duplication', `npm run --silent duplication -- ${base}`, async () => {
		const { code, stdout, stderr } = await run(process.execPath, ['scripts/new-duplication.mjs', base, '--json']);
		if (code !== 0) throw new Error(stderr.trim() || `exited ${code}`);
		return JSON.parse(stdout).findings.map(({ locations, lines }) => ({
			severity: 'advisory',
			path: locations[0],
			message: `${lines} lines copied; the same block is at ${locations[1]}.`,
			fix: 'Read the other copy before keeping a second one. A match alone is no reason to extract a shared helper.'
		}));
	});
}

function tests(files) {
	const quoted = files.map((file) => `'${file}'`).join(' ');
	return check('tests', `npx vitest run ${quoted}`, async () => {
		const temp = mkdtempSync(path.join(tmpdir(), 'agent-check-'));
		try {
			const output = path.join(temp, 'vitest.json');
			const { code, stderr } = await run(process.execPath, [
				path.join(root, 'node_modules/vitest/vitest.mjs'),
				'run',
				'--reporter=json',
				`--outputFile=${output}`,
				...files
			]);
			if (!existsSync(output)) throw new Error(stderr.trim().split('\n').slice(-5).join('\n') || `exited ${code}`);
			const report = JSON.parse(readFileSync(output, 'utf8'));
			const failures = report.testResults.flatMap((suite) => {
				const file = path.relative(root, suite.name).split(path.sep).join('/');
				const failed = suite.assertionResults.filter((test) => test.status === 'failed');
				if (!failed.length && suite.status === 'failed')
					return [{ severity: 'error', path: file, message: suite.message || 'The test file failed to run.' }];
				return failed.map((test) => ({
					severity: 'error',
					path: file,
					line: test.location?.line,
					message: `${test.fullName}: ${(test.failureMessages[0] ?? '').split('\n')[0]}`
				}));
			});
			if (code !== 0 && !failures.length)
				return [
					{
						severity: 'error',
						message: `Vitest exited ${code} although every test passed: an error was raised outside a test, such as an expect that ran after its test ended.`,
						fix: `Run npx vitest run ${quoted} to see it.`
					}
				];
			return failures;
		} finally {
			rmSync(temp, { recursive: true, force: true });
		}
	});
}

const readText = (file) => {
	try {
		return readFileSync(path.join(root, file), 'utf8');
	} catch {
		return '';
	}
};

const listed = (files) => files.slice(0, 5).join(', ') + (files.length > 5 ? ` and ${files.length - 5} more` : '');

// Who imports a file, directly or through barrels. The deleted files join the graph so their importers resolve to them.
export function importerLookup(planner, sources, deleted, read) {
	const files = [...new Set([...sources, ...deleted])];
	const barrels = new Map();
	const graph = planner.importers(files, read, barrels);
	return (file) => {
		const direct = new Set(graph.get(file));
		direct.delete(file);
		const through = new Set();
		for (const barrel of planner.reachable(file, barrels)) {
			for (const importer of graph.get(barrel) ?? [])
				if (importer !== file && !direct.has(importer)) through.add(importer);
		}
		return { direct: [...direct].sort(), through: [...through].sort() };
	};
}

// One advisory per edited or deleted file that other files still import.
export function callerFindings(edited, deleted, lookup) {
	const findings = [];
	const add = (file, lead, fix) => {
		const { direct, through } = lookup(file);
		const total = direct.length + through.length;
		if (!total) return;
		const how = through.length ? ` (${direct.length} directly, ${through.length} through barrels)` : '';
		findings.push({
			severity: 'advisory',
			path: file,
			message: `${lead} Imported by ${total} file${total === 1 ? '' : 's'}${how}: ${listed([...direct.slice(0, 3), ...through, ...direct.slice(3)])}.`,
			fix
		});
	};
	for (const { file, names } of edited)
		add(
			file,
			`Changed ${names.join(', ')}.`,
			'npm run gate type-checks them. Read the ones whose behavior depends on what changed.'
		);
	for (const file of deleted) add(file, 'Deleted.', 'Check for unresolved imports and update affected callers.');
	return findings;
}

function callers(files, deleted, diffBase, planner, sources) {
	return check('callers', 'npm run check', async () => {
		const { default: ts } = await import('typescript');
		const edited = [];
		for (const file of files.filter((file) => sourceFile.test(file))) {
			const before = await run('git', ['show', `${diffBase}:${file}`]);
			if (before.code !== 0) continue;
			const names = changedExports(exportedApi(ts, file, before.stdout), exportedApi(ts, file, readText(file)));
			if (names.length) edited.push({ file, names });
		}
		const removed = deleted.filter((file) => sourceFile.test(file));
		if (!edited.length && !removed.length) return [];
		return callerFindings(edited, removed, importerLookup(planner, sources, removed, readText));
	});
}

async function scope(values, positionals) {
	if (values.handoff) {
		if (positionals.length) throw new Error('--handoff checks every change since the base. Leave out the paths.');
		const base = values.base ?? 'origin/main';
		const known = await run('git', ['rev-parse', '--verify', '--quiet', `${base}^{commit}`]);
		if (known.code !== 0)
			throw new Error(`base ref '${base}' does not exist here. Fetch it (git fetch origin main) or pass --base REF.`);
		const mergeBase = (await git('merge-base', base, 'HEAD')).trim();
		return { mode: 'handoff', base, diffBase: mergeBase, paths: changedFiles(root, mergeBase), skipped: [] };
	}
	if (values.base) throw new Error('--base applies to --handoff only.');
	if (!positionals.length) return { mode: 'edit', diffBase: 'HEAD', paths: changedFiles(root, 'HEAD'), skipped: [] };
	const asked = positionals.map((input) => ({
		input,
		file: path.relative(root, path.resolve(input)).split(path.sep).join('/')
	}));
	const inside = asked.filter(({ file }) => file && !file.startsWith('../') && !path.isAbsolute(file));
	const literal = inside.map(({ file }) => `:(literal)${file}`);
	// ls-files misses a deletion already staged with git rm; the diff against HEAD has it.
	const tracked = new Set(
		inside.length
			? [
					...(await gitPaths('ls-files', '--cached', '--others', '--exclude-standard', '--', ...literal)),
					...(await gitPaths('diff', '--name-only', '--no-renames', 'HEAD', '--', ...literal))
				]
			: []
	);
	return {
		mode: 'edit',
		diffBase: 'HEAD',
		paths: [...new Set(inside.map(({ file }) => file).filter((file) => tracked.has(file)))],
		skipped: asked.filter(({ file }) => !tracked.has(file)).map(({ input }) => input)
	};
}

async function report(values, positionals) {
	const started = performance.now();
	const { mode, base, diffBase, paths, skipped } = await scope(values, positionals);
	const present = paths.filter((file) => existsSync(path.join(root, file)));
	const deleted = paths.filter((file) => !present.includes(file));
	const untracked = new Set(present.length ? await gitPaths('ls-files', '--others', '--exclude-standard') : []);
	const tracked = present.filter((file) => !untracked.has(file));
	const changed = parseDiff(
		tracked.length
			? await git(
					'diff',
					'-U0',
					'--no-renames',
					'--no-color',
					'--src-prefix=a/',
					'--dst-prefix=b/',
					diffBase,
					'--',
					...tracked
				)
			: ''
	);
	for (const file of untracked) if (present.includes(file)) changed.set(file, null);
	for (const file of tracked) if (!changed.has(file)) changed.set(file, new Set());

	const markdown = present.filter((file) => file.endsWith('.md'));
	const other = present.filter((file) => !file.endsWith('.md'));
	const scripts = present.filter((file) => lintable.test(file));
	let planned = null;
	let graph = null;
	const selected = [];
	if (mode === 'handoff') {
		const planner = await import('./verification/plan.mjs');
		planned = await planner.plan(['--base', base]);
		// The planner lists invariant tests as one Vitest command. Database contract tests belong to test:db and stay required.
		const invariant = (planned.checks ?? []).find((item) => item.command.startsWith('npx vitest run '));
		if (invariant) planned.checks = planned.checks.filter((item) => item !== invariant);
		selected.push(
			...new Set(
				[...present.filter((file) => testFile.test(file)), ...(invariant?.tests ?? [])].filter(
					(file) => !databaseTest.test(file)
				)
			)
		);
		graph = {
			planner,
			sources: await gitPaths('ls-files', '--cached', '--others', '--exclude-standard', '--', 'src')
		};
	}

	// Child processes start first: ESLint runs in this process and holds the event loop until it finishes.
	const pending = [];
	if (other.length) pending.push(prettier(other));
	if (markdown.length) pending.push(prettier(markdown, ['--ignore-path', '/dev/null']));
	if (classifyChanges(paths).application) pending.push(governance());
	if (mode === 'handoff') pending.push(knip());
	if (selected.length) pending.push(tests(selected.sort()));
	if (mode === 'handoff' && present.some((file) => file.startsWith('src/'))) pending.push(duplication(base));
	if (markdown.length || deleted.length) pending.push(documentLinks());
	if (graph)
		pending.push(
			callers(
				tracked,
				deleted,
				diffBase,
				graph.planner,
				graph.sources.filter((file) => sourceFile.test(file))
			)
		);
	if (scripts.length) pending.push(eslint(scripts, changed));

	const checks = await Promise.all(pending);
	const result = outcome(checks);
	// An unknown database selection could hide a required database check, so it blocks a pass.
	const unplanned =
		planned?.status !== 'PASS'
			? planned?.message
			: planned.database === null
				? (planned.manual.find((item) => item.startsWith('Could not trace')) ?? 'Database selection is unknown.')
				: null;
	if (unplanned) {
		checks.push({
			id: 'plan',
			status: 'unavailable',
			command: `npm run --silent verify:app -- plan --base ${base}`,
			ms: 0,
			findings: [],
			reason: unplanned
		});
		Object.assign(result, outcome(checks));
	}
	return {
		status: result.status,
		exit: result.exit,
		mode,
		...(base ? { base, mergeBase: diffBase } : {}),
		files: { checked: present.length, deleted, skipped },
		checks,
		...(planned?.status === 'PASS'
			? {
					required: planned.checks,
					journeys: planned.recipes.map(({ recipe, title, because }) => ({ recipe, title, because })),
					manual: planned.manual
				}
			: {}),
		ms: Math.round(performance.now() - started)
	};
}

function text(result) {
	const where =
		result.mode === 'handoff' ? ` since ${result.mergeBase.slice(0, 9)} (merge base of ${result.base})` : '';
	const out = [
		`agent:check ${result.mode}: ${result.files.checked} file${result.files.checked === 1 ? '' : 's'}${where}, ${(result.ms / 1000).toFixed(1)}s`
	];
	if (result.files.skipped.length)
		out.push(`Skipped (outside the checkout or ignored by git): ${result.files.skipped.join(', ')}`);
	if (result.files.deleted.length) out.push(`Deleted: ${result.files.deleted.join(', ')}`);
	for (const check of result.checks) {
		if (check.status === 'pass') continue;
		if (check.status === 'unavailable') {
			out.push(`UNAVAILABLE ${check.id}: ${check.reason}`, `  After resolving the blocker, run: ${check.command}`);
			continue;
		}
		for (const finding of check.findings.slice(0, shown)) {
			const at = finding.path ? `${finding.path}${finding.line ? `:${finding.line}` : ''} ` : '';
			const rule = finding.rule ? `${finding.rule}: ` : '';
			out.push(`${finding.severity === 'error' ? 'FAIL' : 'ADVISORY'} ${check.id} ${at}${rule}${finding.message}`);
			if (finding.fix) out.push(`  ${finding.fix}`);
		}
		if (check.findings.length > shown)
			out.push(`  ... ${check.findings.length - shown} more from ${check.id}; see --json`);
	}
	const passed = result.checks.filter((check) => check.status === 'pass').map((check) => check.id);
	if (passed.length) out.push(`PASS ${passed.join(', ')}`);
	if (result.journeys?.length) {
		out.push('Planned, not verified. Drive with the verify-trooptotask skill:');
		for (const journey of result.journeys) out.push(`  ${journey.recipe} (${journey.because.join('; ')})`);
	}
	for (const item of result.manual ?? []) out.push(`Manual: ${item}`);
	if (result.required) out.push(`REQUIRED, not run here: ${result.required.map((item) => item.command).join('; ')}`);
	else out.push('REQUIRED before handoff: npm run --silent agent:check -- --handoff, npm run gate, npm run build');
	out.push(
		{
			fail: 'Result: FAIL. Fix the FAIL lines and run agent:check again.',
			blocked: 'Result: INCOMPLETE. A check could not run, so this is not a pass.',
			advisory: 'Result: no failures. Read the ADVISORY lines.',
			pass: 'Result: no failures.'
		}[result.status]
	);
	return out.join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	let json = false;
	try {
		const { values, positionals } = parseArgs({
			allowPositionals: true,
			options: {
				handoff: { type: 'boolean' },
				base: { type: 'string' },
				json: { type: 'boolean' },
				help: { type: 'boolean', short: 'h' }
			}
		});
		json = Boolean(values.json);
		if (values.help) console.log(help);
		else {
			const result = await report(values, positionals);
			console.log(json ? JSON.stringify(result) : text(result));
			process.exitCode = result.exit;
		}
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		console.log(
			json ? JSON.stringify({ status: 'blocked', exit: 2, message }) : `agent:check could not run: ${message}`
		);
		process.exitCode = 2;
	}
}
