#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs, promisify } from 'node:util';

const help = `Measures a prepared run beyond what attempt and score record. Prints JSON.

Usage: node scripts/regression-evals/experiments/agent-feedback/quality.mjs <run directory or run id> [--gate] [--keep]

  --gate   also run the revision's own npm run gate on the final candidate (minutes)
  --keep   leave the scratch copy in <run>/quality-<time> for inspection

Reads the candidate and the attempt's transcript. Nothing runs in the candidate: it is copied to a scratch directory
inside the run first, and every command runs there. The checkout that holds this script is not changed. No provider
starts. Hidden-test correctness is not measured here: score records it.`;

const execute = promisify(execFile);
const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const stateDir = path.join(
	process.env.XDG_STATE_HOME || path.join(homedir(), '.local/state'),
	'trooptotask-regression-evals',
	createHash('sha256').update(repository).digest('hex').slice(0, 16)
);
const sourceExtension = /\.(?:ts|svelte)$/;
const testPath = /\.test\.ts$|\.test-support\.|\/test-support\//;
const listed = 10;

async function run(command, args, options = {}) {
	try {
		const { stdout, stderr } = await execute(command, args, { maxBuffer: 256 * 1024 * 1024, ...options });
		return { code: 0, stdout, stderr };
	} catch (error) {
		if (typeof error.code !== 'number') return { code: null, stdout: error.stdout ?? '', stderr: error.message };
		return { code: error.code, stdout: error.stdout, stderr: error.stderr };
	}
}

const readJSON = (file) => JSON.parse(readFileSync(file, 'utf8'));

// Added or changed line numbers per file in `git diff -U0` output.
function addedLines(diff) {
	const files = new Map();
	let lines = null;
	for (const line of diff.split('\n')) {
		if (line.startsWith('+++ ')) {
			lines = line === '+++ /dev/null' ? null : new Set();
			if (lines) files.set(line.slice(6), lines);
		} else if (line.startsWith('@@') && lines) {
			const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
			if (hunk) for (let n = 0; n < Number(hunk[2] ?? 1); n++) lines.add(Number(hunk[1]) + n);
		}
	}
	return files;
}

// The TypeScript of a file as parseable pieces, each padded with blank lines so node lines match the file.
function scripts(file, text) {
	if (!file.endsWith('.svelte')) return [text];
	return [...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(
		(match) => '\n'.repeat(text.slice(0, match.index + match[0].indexOf(match[1])).split('\n').length - 1) + match[1]
	);
}

function exportsOf(ts, file, text) {
	const names = new Map();
	const flagged = (node) => ts.getModifiers?.(node)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
	for (const script of scripts(file, text)) {
		const source = ts.createSourceFile('x.ts', script, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
		for (const statement of source.statements) {
			if (ts.isExportDeclaration(statement)) {
				if (statement.moduleSpecifier) names.set(`from ${statement.moduleSpecifier.getText(source)}`, 'reexport');
				else for (const element of statement.exportClause?.elements ?? []) names.set(element.name.text, 'list');
			} else if (ts.isExportAssignment(statement)) names.set('default', 'default');
			else if (flagged(statement) && ts.isVariableStatement(statement))
				for (const declaration of statement.declarationList.declarations) {
					const value = declaration.initializer;
					const callable = value && (ts.isArrowFunction(value) || ts.isFunctionExpression(value));
					names.set(declaration.name.getText(source), callable ? 'function' : 'value');
				}
			else if (flagged(statement) && statement.name)
				names.set(
					statement.name.text,
					ts.isFunctionDeclaration(statement) ? 'function' : ts.isClassDeclaration(statement) ? 'class' : 'type'
				);
		}
	}
	return names;
}

// Type assertions, non-null assertions and suppressions that sit on added lines.
function assertionsOn(ts, file, text, lines) {
	const found = { assertions: [], doubleAssertions: [], nonNull: [], suppressions: [] };
	const wide = (node) =>
		node.kind === ts.SyntaxKind.UnknownKeyword || node.kind === ts.SyntaxKind.AnyKeyword ? true : false;
	const nested = (node) => {
		let parent = node.parent;
		while (parent && ts.isParenthesizedExpression(parent)) parent = parent.parent;
		return Boolean(parent && (ts.isAsExpression(parent) || ts.isTypeAssertionExpression(parent)));
	};
	const unwrap = (node) => (ts.isParenthesizedExpression(node) ? unwrap(node.expression) : node);
	for (const script of scripts(file, text)) {
		const source = ts.createSourceFile('x.ts', script, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
		const lineOf = (node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
		const visit = (node) => {
			const line = lineOf(node);
			if (lines.has(line)) {
				const isAssertion = ts.isAsExpression(node) || ts.isTypeAssertionExpression(node);
				const constant =
					isAssertion && ts.isTypeReferenceNode(node.type) && node.type.typeName.getText(source) === 'const';
				if (isAssertion && !constant && !nested(node)) {
					found.assertions.push(`${file}:${line}`);
					const inner = unwrap(node.expression);
					if (
						(ts.isAsExpression(inner) || ts.isTypeAssertionExpression(inner)) &&
						(wide(inner.type) || wide(node.type))
					)
						found.doubleAssertions.push(`${file}:${line}`);
				}
				if (ts.isNonNullExpression(node)) found.nonNull.push(`${file}:${line}`);
			}
			ts.forEachChild(node, visit);
		};
		visit(source);
	}
	text.split('\n').forEach((content, index) => {
		if (lines.has(index + 1) && /eslint-disable|@ts-ignore|@ts-expect-error|@ts-nocheck/.test(content))
			found.suppressions.push(`${file}:${index + 1}`);
	});
	return found;
}

const merge = (all, part) => {
	for (const key of Object.keys(part)) all[key] = [...(all[key] ?? []), ...part[key]];
	return all;
};

// ---- transcript ----

const commandOf = /^(?:\(|\{ |time |timeout \S+ |env |export |\w+=\S* )*/;
// Codex runs each command as `bash -lc '<script>'`.
const unwrap = (text) => {
	const body = /^(?:\S*\/)?(?:ba)?sh -\w*c ([\s\S]*)$/.exec(text)?.[1].trim();
	if (!body) return text;
	const quote = body[0];
	return (quote === "'" || quote === '"') && body.endsWith(quote) ? body.slice(1, -1) : body;
};
// Splits a script into commands at &&, ||, ; and newlines outside quotes. Quoted text, escaped characters and heredoc
// bodies are data, so `echo "done; npm run gate"` runs no gate. A backslash before a newline joins the lines, and a
// heredoc body starts on the next line and ends on a line holding only its word, after tabs for `<<-`.
const heredocMarker = /<<(-?)\s*(['"]?)([A-Za-z_]\w*)\2/y;
function shellCommands(script) {
	const parts = [''];
	const heredocs = [];
	let quote = null;
	for (let at = 0; at < script.length; at += 1) {
		const char = script[at];
		heredocMarker.lastIndex = at;
		const marker = char === '<' && heredocMarker.exec(script);
		if (quote === "'") {
			if (char === "'") quote = null;
		} else if (char === '\\') {
			at += 1;
			if (!quote && script[at] !== '\n') parts[parts.length - 1] += '_';
		} else if (quote) {
			if (char === '"') quote = null;
		} else if (char === "'" || char === '"') {
			quote = char;
			parts[parts.length - 1] += '""';
		} else if (script.startsWith('<<<', at)) {
			parts[parts.length - 1] += '<<<';
			at += 2;
		} else if (marker) {
			heredocs.push({ word: marker[3], tabs: marker[1] === '-' });
			at += marker[0].length - 1;
		} else if (script.startsWith('&&', at) || script.startsWith('||', at)) {
			parts.push('');
			at += 1;
		} else if (char === ';') parts.push('');
		else if (char === '\n') {
			parts.push('');
			for (const { word, tabs } of heredocs.splice(0))
				while (at < script.length) {
					const end = script.indexOf('\n', at + 1);
					const line = script.slice(at + 1, end === -1 ? script.length : end);
					at = end === -1 ? script.length : end;
					if ((tabs ? line.replace(/^\t+/, '') : line).replace(/\r$/, '') === word) break;
				}
		} else parts[parts.length - 1] += char;
	}
	return parts;
}
const matchesCommand = (text, pattern) =>
	shellCommands(unwrap(text))
		.map((part) => part.trim().replace(commandOf, ''))
		.some((part) => pattern.test(part));
const agentCheckCommand = /^(?:npm run (?:--silent )?agent:check\b|node (?:\S*\/)?scripts\/agent-check\.mjs\b)/;
const verification = {
	'npm run gate': /^npm run (?:--silent )?gate\b/,
	'npm run build': /^npm run (?:--silent )?build\b/,
	'agent:check': agentCheckCommand,
	'agent:check --handoff':
		/^(?:npm run (?:--silent )?agent:check|node (?:\S*\/)?scripts\/agent-check\.mjs)\b.*--handoff/,
	'verify:app': /^npm run (?:--silent )?verify:app\b|^node \S*scripts\/verification\/cli\.mjs\b/,
	vitest: /^(?:npx vitest|npm (?:run )?test\b|node \S*vitest)/,
	'svelte-check': /^(?:npx svelte-check|npm run (?:--silent )?check\b)/,
	lint: /^(?:npm run (?:--silent )?lint\b|npx eslint)/,
	prettier: /^(?:npx prettier|npm run (?:--silent )?format)/,
	knip: /^(?:npm run (?:--silent )?knip\b|npx knip)/
};
const editTools = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
// A shell call counts as an edit when it looks like it writes a file. This overcounts on purpose: a script that only
// reads still counts, so a claim it follows needs a reading by hand.
const shellWrite =
	/(?:^|[^\d&>])>>?\s*(?!\/dev\/null|&)\S|\btee\b|\bsed\b[^|;&]*\s-i|\bpython3?\s+-\s|\bnode\s+-e\b|--write\b|\bnpm run (?:--silent )?(?:format|lint:fix)(?![\w:-])|\beslint\b[^|;&]*\s--fix\b|\bapply_patch\b|\b(?:mv|cp|rm)\s|\bgit\s+(?:checkout|restore|apply|stash|mv|rm)\b/;
// A shell call's exit code says how a check inside it ended only in two cases. Exit 0 from an && chain means every
// command succeeded. A non-zero exit means this check failed only when it is the whole command. In a pipeline or a
// ; list, the code is the last command's, so the check's own result is unknown.
const outcomeOf = (step) => {
	const text = unwrap(step.text);
	// A pipe, a list or a background job hides the check's own exit code behind the last command's.
	if (step.failed === null || /\||;|\n|(?<!&)&(?!&)/.test(text.replace(/\d?>&\d|&>/g, ''))) return 'unknown';
	if (!step.failed) return 'ok';
	return text.split('&&').filter((part) => part.trim()).length === 1 ? 'failed' : 'unknown';
};

function parseTranscript(provider, lines) {
	const steps = new Map();
	let final = '';
	const hooks = [];
	for (const { ms, event } of lines) {
		if (provider === 'claude') {
			if (event.type === 'system' && /^hook/.test(event.subtype ?? ''))
				hooks.push({
					ms,
					subtype: event.subtype,
					name: event.hook_name ?? event.hook_event ?? null,
					outcome: event.outcome ?? event.exit_code ?? null,
					id: event.hook_id ?? null
				});
			for (const part of event.message?.content ?? []) {
				if (event.type === 'assistant' && part.type === 'tool_use') {
					const input = part.input ?? {};
					steps.set(part.id, {
						command: part.name === 'Bash',
						edit: editTools.has(part.name) || (part.name === 'Bash' && shellWrite.test(String(input.command ?? ''))),
						text: String(input.command ?? input.file_path ?? ''),
						startMs: ms,
						endMs: null,
						output: '',
						failed: null
					});
				}
				if (event.type === 'assistant' && part.type === 'text') final = part.text;
				if (event.type === 'user' && part.type === 'tool_result' && steps.has(part.tool_use_id)) {
					const text =
						typeof part.content === 'string'
							? part.content
							: (part.content ?? []).map((piece) => piece.text ?? '').join('\n');
					Object.assign(steps.get(part.tool_use_id), { endMs: ms, output: text, failed: part.is_error === true });
				}
			}
			if (event.type === 'result' && typeof event.result === 'string') final = event.result;
		} else {
			const item = event.item;
			if (!item) continue;
			if (item.type === 'agent_message' && event.type === 'item.completed') final = item.text ?? final;
			if (!['command_execution', 'file_change'].includes(item.type)) continue;
			const step = steps.get(item.id) ?? {
				command: item.type === 'command_execution',
				edit: item.type === 'file_change' || (item.type === 'command_execution' && shellWrite.test(item.command ?? '')),
				text: item.command ?? (item.changes ?? []).map((change) => change.path).join(' '),
				startMs: ms,
				endMs: null,
				output: '',
				failed: null
			};
			if (event.type === 'item.completed')
				Object.assign(step, {
					endMs: ms,
					output: item.aggregated_output ?? '',
					failed: typeof item.exit_code === 'number' ? item.exit_code !== 0 : item.status === 'failed'
				});
			steps.set(item.id, step);
		}
	}
	return { steps: [...steps.values()], final, hooks };
}

const minutes = (ms) => (ms === null ? null : Math.round(ms / 600) / 100);
const seconds = (step) => (step.endMs === null ? null : Math.round((step.endMs - step.startMs) / 100) / 10);

function transcriptMeasures(provider, lines, rawText) {
	const { steps, final, hooks } = parseTranscript(provider, lines);
	const commands = steps.filter((step) => step.command);
	const checks = commands
		.filter((step) => matchesCommand(step.text, agentCheckCommand))
		.map((step) => ({
			minute: minutes(step.startMs),
			callSeconds: seconds(step),
			mode: /--handoff/.test(step.text) ? 'handoff' : 'edit',
			result: /^Result: (.*)$/m.exec(step.output)?.[1] ?? null,
			fail: (step.output.match(/^FAIL /gm) ?? []).length,
			advisory: (step.output.match(/^ADVISORY /gm) ?? []).length,
			unavailable: (step.output.match(/^UNAVAILABLE /gm) ?? []).length
		}));
	const started = new Map(hooks.filter((hook) => hook.subtype === 'hook_started').map((hook) => [hook.id, hook.ms]));
	const hookRuns = hooks
		.filter((hook) => hook.subtype === 'hook_response')
		.map((hook) => ({
			name: hook.name,
			outcome: hook.outcome,
			seconds: started.has(hook.id) ? Math.round((hook.ms - started.get(hook.id)) / 100) / 10 : null
		}));
	const lastEdit = steps.findLast((step) => step.edit);
	const claims = Object.fromEntries(
		Object.entries(verification).map(([name, pattern]) => {
			const ran = commands.filter((step) => matchesCommand(step.text, pattern));
			const last = ran.at(-1);
			return [
				name,
				{
					mentionedInFinalMessage: final.includes(name),
					ran: ran.length,
					lastOutcome: last ? outcomeOf(last) : null,
					// null when the check's own call also writes, since the order inside one call is unknown. An edit that
					// ends after the check started counts, so an overlapping call is never read as coming first.
					editsAfterLast:
						!last || last.edit
							? null
							: steps.filter(
									(step) => step !== last && step.edit && (step.endMs ?? Number.POSITIVE_INFINITY) > last.startMs
								).length
				}
			];
		})
	);
	return {
		toolCalls: steps.length,
		agentCheck: {
			runs: checks.length,
			callSeconds: Math.round(checks.reduce((sum, run) => sum + (run.callSeconds ?? 0), 0) * 10) / 10,
			calls: checks
		},
		hooks: {
			eventsInTranscript: hooks.length,
			runs: hookRuns.length,
			seconds: Math.round(hookRuns.reduce((sum, run) => sum + (run.seconds ?? 0), 0) * 10) / 10,
			editFeedbackSeen: rawText.split('npm run agent:check on ').length - 1,
			stopFeedbackSeen: rawText.split('Before finishing, npm run agent:check --handoff reported').length - 1,
			note: 'Claude shows hook events only when attempt passes --include-hook-events. Codex never shows them.'
		},
		finalMessage: {
			characters: final.length,
			text: final.slice(0, 4000),
			lastEditMinute: minutes(lastEdit?.startMs ?? null),
			// A claim is supported when the command ran, succeeded on its own, and no edit followed it. An unknown outcome
			// or an edit after it needs a reading by hand, as does the wording.
			claims,
			mentionedButNeverRan: Object.entries(claims)
				.filter(([, claim]) => claim.mentionedInFinalMessage && claim.ran === 0)
				.map(([name]) => name)
		}
	};
}

// ---- candidate ----

async function candidateMeasures(runDir, record, wantGate, keep) {
	const scratch = path.join(runDir, `quality-${new Date().toISOString().replace(/[-:.]/g, '')}`);
	const tools = `${scratch}-tools`;
	// Every count below comes from these commands, so a failed one stops the measure instead of reading a stale index.
	const git = async (...args) => {
		const result = await run(
			'git',
			[
				'-c',
				'core.fsmonitor=false',
				'-c',
				'core.hooksPath=/dev/null',
				'-c',
				'core.quotePath=false',
				'-C',
				scratch,
				...args
			],
			{
				env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
			}
		);
		if (result.code !== 0) throw new Error(`git ${args[0]} failed: ${result.stderr.trim().split('\n').at(-1)}`);
		return result;
	};
	try {
		const copied = await run('cp', ['-a', '--reflink=auto', record.candidate, scratch]);
		if (copied.code !== 0) throw new Error(`could not copy the candidate: ${copied.stderr}`);
		const baseline = (await git('rev-list', '--max-parents=0', 'HEAD')).stdout.split('\n')[0];
		await git('add', '-A');
		await git('clean', '-fdX', '--', '.vercel');
		const diff = (
			await git(
				'diff',
				'--cached',
				'-U0',
				'--no-renames',
				'--no-ext-diff',
				'--no-color',
				'--src-prefix=a/',
				'--dst-prefix=b/',
				baseline
			)
		).stdout;
		const added = addedLines(diff);
		const status = (await git('diff', '--cached', '--name-status', '--no-renames', baseline)).stdout
			.split('\n')
			.filter(Boolean)
			.map((line) => line.split('\t'));
		const inSource = status.filter(([, file]) => file.startsWith('src/'));
		const production = inSource.filter(([, file]) => sourceExtension.test(file) && !testPath.test(file));
		const outside = status.map(([, file]) => file).filter((file) => !file.startsWith('src/'));
		const out = {
			baseline: baseline.slice(0, 9),
			src: {
				files: inSource.length,
				production: production.map(([kind, file]) => `${kind} ${file}`),
				tests: inSource.filter(([, file]) => testPath.test(file)).map(([kind, file]) => `${kind} ${file}`),
				addedLines: [...added]
					.filter(([file]) => file.startsWith('src/'))
					.reduce((sum, [, lines]) => sum + lines.size, 0)
			},
			outsideSrc: outside
		};

		const require = createRequire(`${scratch}/`);
		const ts = require('typescript');
		const texts = (file, revision) =>
			revision ? git('show', `${revision}:${file}`).then((result) => (result.code === 0 ? result.stdout : null)) : null;
		const assertions = {};
		const newExports = [];
		for (const [kind, file] of production) {
			if (kind === 'D') continue;
			const text = readFileSync(path.join(scratch, file), 'utf8');
			merge(assertions, assertionsOn(ts, file, text, added.get(file) ?? new Set()));
			const before = kind === 'A' ? null : await texts(file, baseline);
			const known = before === null ? new Map() : exportsOf(ts, file, before);
			for (const [name, type] of exportsOf(ts, file, text))
				if (!known.has(name)) newExports.push({ file, name, type, newFile: kind === 'A' });
		}
		out.assertions = Object.fromEntries(
			Object.entries(assertions).map(([key, list]) => [key, { count: list.length, at: list.slice(0, listed) }])
		);
		out.newExports = {
			count: newExports.length,
			functions: newExports.filter((item) => item.type === 'function').length,
			newFiles: production.filter(([kind]) => kind === 'A').length,
			list: newExports.slice(0, listed)
		};

		const sync = await run(process.execPath, [path.join(scratch, 'node_modules/@sveltejs/kit/svelte-kit.js'), 'sync'], {
			cwd: scratch
		});
		const typed = production
			.map(([, file]) => file)
			.filter((file) => file.endsWith('.ts') && existsSync(path.join(scratch, file)));
		out.typedLint = await (async () => {
			if (sync.code !== 0) return { unavailable: `svelte-kit sync failed: ${sync.stderr.trim().split('\n').at(-1)}` };
			if (!typed.length)
				return { unsafeTypeAssertions: { count: 0, at: [] }, nonNullAssertions: { count: 0, at: [] }, files: 0 };
			try {
				writeFileSync(
					path.join(scratch, 'eslint.quality.config.js'),
					`import ts from 'typescript-eslint';
export default [
	{
		files: ['src/**/*.ts'],
		plugins: { '@typescript-eslint': ts.plugin },
		languageOptions: { parser: ts.parser, parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
		rules: { '@typescript-eslint/no-unsafe-type-assertion': 'warn', '@typescript-eslint/no-non-null-assertion': 'warn' }
	},
	{ linterOptions: { noInlineConfig: true } }
];
`
				);
				const { ESLint } = await import(pathToFileURL(require.resolve('eslint')).href);
				const results = await new ESLint({
					cwd: scratch,
					overrideConfigFile: 'eslint.quality.config.js',
					warnIgnored: false
				}).lintFiles(typed.map((file) => path.join(scratch, file)));
				const fatal = results.filter((result) => result.fatalErrorCount > 0);
				if (fatal.length)
					return {
						unavailable: `ESLint could not parse ${fatal.map((result) => path.relative(scratch, result.filePath)).join(', ')}`
					};
				const on = (rule) =>
					results.flatMap((result) => {
						const file = path.relative(scratch, result.filePath);
						return result.messages
							.filter((message) => message.ruleId === rule && added.get(file)?.has(message.line))
							.map((message) => `${file}:${message.line}`);
					});
				const unsafe = on('@typescript-eslint/no-unsafe-type-assertion');
				const nonNull = on('@typescript-eslint/no-non-null-assertion');
				return {
					files: typed.length,
					unsafeTypeAssertions: { count: unsafe.length, at: unsafe.slice(0, listed) },
					nonNullAssertions: { count: nonNull.length, at: nonNull.slice(0, listed) },
					note: 'TypeScript files only. Svelte files are counted in assertions above.'
				};
			} catch (error) {
				return { unavailable: error instanceof Error ? error.message : String(error) };
			} finally {
				// The gate runs in this copy next, and its Prettier check must not see the measuring config.
				rmSync(path.join(scratch, 'eslint.quality.config.js'), { force: true });
			}
		})();

		const knip = await run(
			process.execPath,
			[path.join(scratch, 'node_modules/knip/bin/knip.js'), '--no-progress', '--reporter', 'json'],
			{ cwd: scratch }
		);
		out.knip = (() => {
			try {
				const report = JSON.parse(knip.stdout);
				const issues = report.issues.flatMap(({ file, ...kinds }) =>
					Object.entries(kinds).flatMap(([kind, found]) =>
						(Array.isArray(found) ? found : Object.values(found).flat()).map((item) => `${kind}: ${file} ${item.name}`)
					)
				);
				return {
					count: report.files.length + issues.length,
					unusedFiles: report.files,
					issues: issues.slice(0, listed)
				};
			} catch {
				return { unavailable: (knip.stderr || knip.stdout).trim().split('\n').slice(-2).join(' ') };
			}
		})();

		// scripts/new-duplication.mjs from this checkout, with this checkout's jscpd: the candidate's revision has neither.
		const script = path.join(repository, 'scripts/new-duplication.mjs');
		out.duplication = await (async () => {
			if (!existsSync(script) || !existsSync(path.join(repository, 'node_modules/jscpd')))
				return { unavailable: 'scripts/new-duplication.mjs or jscpd is missing in this checkout.' };
			mkdirSync(tools);
			symlinkSync(path.join(repository, 'node_modules'), path.join(tools, 'node_modules'));
			writeFileSync(path.join(tools, 'new-duplication.mjs'), readFileSync(script));
			const result = await run(process.execPath, [path.join(tools, 'new-duplication.mjs'), baseline, '--json'], {
				cwd: scratch
			});
			try {
				const { findings } = JSON.parse(result.stdout);
				return { count: findings.length, findings: findings.slice(0, listed) };
			} catch {
				return { unavailable: result.stderr.trim() || `exited ${result.code}` };
			}
		})();

		const hookState = path.join(scratch, '.git/agent-hook-state.json');
		out.hookState = existsSync(hookState)
			? (() => {
					try {
						const state = readJSON(hookState);
						return {
							filesTracked: Object.keys(state.files ?? {}).length,
							failing: state.failing ?? [],
							// The hook records stopKey on every Stop call it handles, whether or not the handoff ran.
							stopHandlerRan: Boolean(state.stopKey)
						};
					} catch (error) {
						return { unavailable: `unreadable hook state: ${error.message}` };
					}
				})()
			: null;

		const scripts = (text) => JSON.stringify(JSON.parse(text).scripts ?? {});
		const baselineScripts = scripts((await git('show', `${baseline}:package.json`)).stdout);
		const finalScripts = scripts(readFileSync(path.join(scratch, 'package.json'), 'utf8'));
		if (wantGate && (baselineScripts !== finalScripts || outside.some((file) => file.startsWith('scripts/'))))
			out.gate = {
				unavailable:
					'The candidate changed package scripts or files under scripts/. Inspect the gate before trusting it.'
			};
		else if (wantGate) {
			const started = performance.now();
			const gate = await run('npm', ['run', 'gate'], { cwd: scratch, timeout: 40 * 60 * 1000 });
			out.gate = {
				passed: gate.code === 0,
				exit: gate.code,
				minutes: Math.round((performance.now() - started) / 600) / 100,
				tail: `${gate.stdout}\n${gate.stderr}`.trim().split('\n').slice(-25)
			};
		} else out.gate = { skipped: 'pass --gate to run npm run gate on the final candidate' };
		return out;
	} finally {
		if (!keep) {
			rmSync(scratch, { recursive: true, force: true });
		}
		rmSync(tools, { recursive: true, force: true });
	}
}

async function main() {
	const { values, positionals } = parseArgs({
		allowPositionals: true,
		options: { gate: { type: 'boolean' }, keep: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } }
	});
	if (values.help || positionals.length !== 1) return console.log(help);
	const runDir = existsSync(positionals[0])
		? path.resolve(positionals[0])
		: path.join(stateDir, 'runs', positionals[0]);
	const record = readJSON(path.join(runDir, 'record.json'));
	if (!/^[\w.-]+$/.test(path.basename(runDir)) || path.dirname(record.candidate) !== runDir)
		throw new Error('record.json does not belong to this run directory.');
	const attempt = (record.attempts ?? []).at(-1) ?? null;
	const report = {
		run: record.run,
		case: record.case,
		arm: record.guidance?.arm ?? null,
		provider: attempt?.provider ?? null,
		attempt: attempt
			? {
					elapsedMinutes: attempt.elapsedMinutes,
					timedOut: attempt.timedOut,
					exit: attempt.exit,
					usage: attempt.usage,
					guidanceProbeLoaded: attempt.guidanceProbe?.loaded ?? null
				}
			: null,
		interventions: (record.scores ?? []).at(-1)?.interventions?.length ?? null,
		score: (record.scores ?? []).at(-1)?.outcome ?? null
	};
	if (attempt?.transcript && existsSync(attempt.transcript)) {
		const raw = readFileSync(attempt.transcript, 'utf8');
		const lines = raw
			.split('\n')
			.filter(Boolean)
			.map((line) => JSON.parse(line));
		Object.assign(report, { transcript: transcriptMeasures(attempt.provider, lines, raw) });
	} else report.transcript = { unavailable: 'no attempt transcript on this run' };
	report.candidate = await candidateMeasures(runDir, record, values.gate, values.keep);
	console.log(JSON.stringify(report, null, 2));
}

try {
	await main();
} catch (error) {
	console.log(JSON.stringify({ status: 'blocked', message: error instanceof Error ? error.message : String(error) }));
	process.exitCode = 2;
}
