#!/usr/bin/env node
import { execFile, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs, promisify } from 'node:util';
import {
	claudeEnvironmentArgs,
	claudeHookEvents,
	codexHookFeedback,
	codexSessionLines,
	environmentSummary,
	judge,
	judgeAttempt,
	openClaudeHome,
	openCodexHome,
	probeClaude,
	probeCodex,
	projectConfig,
	providerEnv,
	requirements,
	stopLiveProviders
} from './provider-session.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repository = await fs.realpath(path.resolve(here, '../..'));
const casesDir = path.join(here, 'cases');
const experimentsDir = path.join(here, 'experiments');
const stateDir = path.join(
	process.env.XDG_STATE_HOME || path.join(homedir(), '.local/state'),
	'trooptotask-regression-evals',
	createHash('sha256').update(repository).digest('hex').slice(0, 16)
);
const runsDir = path.join(stateDir, 'runs');
const controlsDir = path.join(stateDir, 'controls');

const help = `TroopToTask regression evaluations. Details: scripts/regression-evals/README.md

npm run --silent eval:regressions -- <command>

list                  Every case with its status and checks
prepare CASE [--variant NAME] [--experiment NAME --arm ARM]
                      Make an isolated pre-fix candidate checkout and print the handoff for Claude or Codex.
                      An experiment arm applies that arm's guidance patch before the Baseline commit
probe RUN --provider claude|codex [--withhold-trust]
                      Start the provider briefly in the run's candidate and record which hooks and MCP servers it
                      loaded. Blocked when the arm needs one that did not load. --withhold-trust skips Codex's
                      project trust, to show a run that must block
attempt RUN --provider claude|codex [--withhold-trust]
                      Probe, then run the provider on a run prepared with --experiment, using the experiment's
                      model, effort and time limit, then ask it to quote the guidance it loaded. Starts a provider.
                      An arm that needs a hook or server that did not load is blocked and never scored
compare EXPERIMENT    Every run of the experiment with its arm, attempt measures and latest score
score RUN [--provider claude|codex|none] [--tool-version TEXT] [--intervention TEXT]... [--live --worker 1|2]
                      Replay the candidate's src/ into a fresh checkout and run the hidden checks
control CASE --at base|fix [--live --worker 1|2]
                      Run the same checks with src/ from the pre-fix or the fix revision
replay CASE           Ask the current planner what it selects for the fix's production paths. No behavior credit
cleanup RUN|CONTROL|--all
                      Delete run and control directories from the private state directory

JSON stdout (except help); exit 0 pass, 1 behavioral FAIL, 2 BLOCKED/INCONCLUSIVE.
Private state: ${stateDir}
`;

class Blocked extends Error {}
const cancelSignals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
class Cancelled extends Blocked {
	constructor(signal) {
		super(`Cancelled by ${signal}.`);
		this.signal = signal;
	}
}
const execute = promisify(execFile);
const run = async (command, args, options = {}) =>
	(await execute(command, args, { maxBuffer: 256 * 1024 * 1024, ...options })).stdout;
const repoGit = (...args) => run('git', ['--no-optional-locks', '-C', repository, ...args]);
const readJSON = async (file) => JSON.parse(await fs.readFile(file, 'utf8'));
async function writeJSON(file, value) {
	await fs.writeFile(`${file}.tmp`, JSON.stringify(value, null, '\t') + '\n', { mode: 0o600 });
	await fs.rename(`${file}.tmp`, file);
}
const exists = (file) =>
	fs.lstat(file).then(
		() => true,
		() => false
	);
const timestamp = () => new Date().toISOString().replace(/[-:.]/g, '');
const shellQuote = (text) => `'${text.replaceAll("'", `'\\''`)}'`;

async function checkoutState() {
	const [head, status, worktrees, stashes, contents] = await Promise.all([
		repoGit('rev-parse', 'HEAD'),
		repoGit('status', '--porcelain=v1', '--untracked-files=all'),
		repoGit('worktree', 'list', '--porcelain'),
		repoGit('stash', 'list'),
		changedContents()
	]);
	return { head: head.trim(), status, worktrees, stashes, contents };
}

async function changedContents() {
	const tracked = await repoGit('diff', '--no-ext-diff', '--binary', 'HEAD');
	const staged = await repoGit('diff', '--no-ext-diff', '--binary', '--cached');
	const untracked = (await repoGit('ls-files', '-z', '--others', '--exclude-standard')).split('\0').filter(Boolean);
	const hashes = untracked.length
		? await new Promise((resolve) => {
				const child = execFile(
					'git',
					['--no-optional-locks', '-C', repository, 'hash-object', '--stdin-paths'],
					{ maxBuffer: 256 * 1024 * 1024 },
					(error, stdout) => resolve(error ? 'unreadable' : stdout)
				);
				child.stdin.end(untracked.join('\n'));
			})
		: '';
	return createHash('sha256').update(tracked).update('\0').update(staged).update('\0').update(hashes).digest('hex');
}

async function readCase(id) {
	if (!id || path.basename(id) !== id || id.startsWith('.')) throw new Blocked('Name a case. Run list.');
	let value;
	try {
		value = await readJSON(path.join(casesDir, id, 'case.json'));
	} catch (error) {
		throw new Blocked(`Cannot read cases/${id}/case.json: ${error.message}`);
	}
	if (value.id !== id) throw new Blocked(`cases/${id}/case.json has id ${value.id}.`);
	if (![value.base, value.fix].every((sha) => /^[0-9a-f]{40}$/.test(sha)))
		throw new Blocked(`cases/${id}/case.json needs full base and fix commit ids.`);
	return value;
}

async function readReadyCase(id) {
	const value = await readCase(id);
	if (value.status !== 'ready') throw new Blocked(`Case ${id} is ${value.status}. ${value.blockedReason ?? ''}`);
	if (!value.checks?.length) throw new Blocked(`Case ${id} has no checks.`);
	return value;
}

async function list() {
	const ids = (await fs.readdir(casesDir, { withFileTypes: true }))
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name)
		.sort();
	const cases = await Promise.all(
		ids.map((id) =>
			readCase(id).then(
				({ title, status, blockedReason, checks }) => ({
					id,
					title,
					status,
					...(blockedReason ? { blockedReason } : {}),
					checks: checks.map(({ id, kind }) => ({ id, kind }))
				}),
				(error) => ({ id, status: 'invalid', error: error.message })
			)
		)
	);
	return { status: 'PASS', cases };
}

const syntheticGitEnv = {
	PATH: process.env.PATH,
	GIT_CONFIG_GLOBAL: '/dev/null',
	GIT_CONFIG_SYSTEM: '/dev/null',
	GIT_AUTHOR_NAME: 'Baseline',
	GIT_AUTHOR_EMAIL: 'baseline@example.invalid',
	GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z',
	GIT_COMMITTER_NAME: 'Baseline',
	GIT_COMMITTER_EMAIL: 'baseline@example.invalid',
	GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z'
};
const syntheticGit = (dir, args, env = {}) => run('git', args, { cwd: dir, env: { ...syntheticGitEnv, ...env } });

async function extract(revision, dir, paths = []) {
	const archive = `${dir}.tar`;
	await repoGit('archive', `--output=${archive}`, revision, ...paths);
	await run('tar', ['-xf', archive, '-C', dir]);
	await fs.rm(archive);
}

async function installModules(revision, dir) {
	const locked = await repoGit('show', `${revision}:package-lock.json`);
	const current = await fs.readFile(path.join(repository, 'package-lock.json'), 'utf8');
	if (locked !== current) {
		await run('npm', ['ci', '--prefer-offline'], { cwd: dir });
		return 'npm ci';
	}
	const modules = path.join(dir, 'node_modules');
	await run('cp', ['-a', '--reflink=auto', path.join(repository, 'node_modules'), modules]);
	for (const cache of ['.cache', '.vite', '.vite-temp', '.vitest'])
		await fs.rm(path.join(modules, cache), { recursive: true, force: true });
	return 'reflink';
}

const ciPublicEnv = { PUBLIC_SUPABASE_URL: 'http://127.0.0.1:59999', PUBLIC_SUPABASE_ANON_KEY: 'ci-synthetic-anon' };
async function baselineRepository(base, dir, patch) {
	await fs.mkdir(dir);
	await extract(base, dir);
	if (patch)
		await run('git', ['apply', '--whitespace=nowarn', patch], { cwd: dir, env: syntheticGitEnv }).catch((error) => {
			throw new Blocked(`${path.basename(patch)} does not apply to ${base}: ${error.stderr || error.message}`);
		});
	await syntheticGit(dir, ['init', '--quiet', '--template=', '--initial-branch=main']);
	await syntheticGit(dir, ['add', '--all', '--force']);
	await syntheticGit(dir, ['commit', '--quiet', '--message', 'Baseline']);
	const dotenv = Object.entries(ciPublicEnv).map(([key, value]) => `${key}=${value}\n`);
	await fs.writeFile(path.join(dir, '.env'), dotenv.join(''));
	return { modules: await installModules(base, dir) };
}

async function toolVersions() {
	return {
		node: process.version,
		npm: (await run('npm', ['--version'])).trim(),
		git: (await run('git', ['--version'])).trim()
	};
}

async function experimentSpec(name) {
	if (!name || !/^[\w-]+$/.test(name)) throw new Blocked('Name an experiment directory in experiments/.');
	const dir = path.join(experimentsDir, name);
	const value = await readJSON(path.join(dir, 'experiment.json')).catch((error) => {
		throw new Blocked(`Cannot read experiments/${name}/experiment.json: ${error.message}`);
	});
	if (value.id !== name) throw new Blocked(`experiments/${name}/experiment.json has id ${value.id}.`);
	return { ...value, dir };
}

async function readExperiment(name) {
	const spec = await experimentSpec(name);
	if (!spec.protocol) return spec;
	const protocol = await experimentSpec(spec.protocol);
	if (protocol.protocol) throw new Blocked('Choose an experiment that defines its own arms.');
	return { ...protocol, id: spec.id, case: spec.case };
}

async function guidanceArm(id, values) {
	if (values.experiment === undefined && values.arm === undefined) return null;
	const experiment = await readExperiment(values.experiment);
	if (experiment.case !== id) throw new Blocked(`Experiment ${experiment.id} runs case ${experiment.case}.`);
	if (!Object.hasOwn(experiment.arms, values.arm ?? ''))
		throw new Blocked(`--arm takes one of ${Object.keys(experiment.arms).join(', ')}.`);
	const name = experiment.arms[values.arm];
	if (name !== null && path.basename(name) !== name)
		throw new Blocked(`Patch ${name} must be in the experiment directory.`);
	const patch = name === null ? null : path.join(experiment.dir, name);
	const paths = patch
		? (await run('git', ['apply', '--numstat', '-z', patch], { cwd: repository }))
				.split('\0')
				.filter(Boolean)
				.map((entry) => entry.split('\t')[2])
		: [];
	if (paths.some((file) => !file || path.isAbsolute(file) || file.split('/').includes('..')))
		throw new Blocked(`${name} names a path outside the candidate.`);
	if (paths.some((file) => file === 'src' || file.startsWith('src/')))
		throw new Blocked(`${name} changes src/, which scoring replays. Guidance patches change guidance only.`);
	return { experiment: experiment.id, arm: values.arm, patch, paths };
}

const sha256 = (contents) => createHash('sha256').update(contents).digest('hex');
const hookFiles = [
	'.githooks/pre-commit',
	'.claude/settings.json',
	'.claude/settings.local.json',
	'.codex/config.toml',
	'.codex/hooks.json'
];

async function guidanceRecord(candidate, arm) {
	const files = {};
	for (const file of new Set(['AGENTS.md', 'CLAUDE.md', ...(arm?.paths ?? [])]))
		files[file] = await fs.readFile(path.join(candidate, file)).then(sha256, () => null);
	// The provider's git sees the user's global config, so ask with its environment.
	const hooksPath = await run('git', ['-C', candidate, 'config', '--get', 'core.hooksPath'], {
		env: providerEnv()
	}).catch(() => '');
	return {
		guidance: {
			experiment: arm?.experiment ?? null,
			arm: arm?.arm ?? null,
			patch: arm?.patch ? path.basename(arm.patch) : null,
			patchSha256: arm?.patch ? sha256(await fs.readFile(arm.patch)) : null,
			files
		},
		activeChecks: {
			gitHooksPath: hooksPath.trim() || null,
			hookFiles: (
				await Promise.all(hookFiles.map(async (file) => ((await exists(path.join(candidate, file))) ? file : null)))
			).filter(Boolean)
		}
	};
}

async function prepare(id, values) {
	const { variant } = values;
	const spec = await readReadyCase(id);
	const arm = await guidanceArm(id, values);
	if (variant !== undefined && !/^[\w-]+$/.test(variant)) throw new Blocked('--variant takes letters, digits, _ or -.');
	const promptFile = variant === undefined ? spec.prompt : `prompt.${variant}.md`;
	if (!promptFile || !(await exists(path.join(casesDir, id, promptFile))))
		throw new Blocked(`cases/${id}/${promptFile ?? 'prompt.md'} does not exist.`);
	const prompt = await fs.readFile(path.join(casesDir, id, promptFile));
	const runId = `${id}-${timestamp()}`;
	const runDir = path.join(runsDir, runId);
	await fs.mkdir(runsDir, { recursive: true, mode: 0o700 });
	await fs.mkdir(runDir, { mode: 0o700 });
	const candidate = path.join(runDir, 'candidate');
	const promptPath = path.join(runDir, 'PROMPT.md');
	let modules;
	try {
		({ modules } = await baselineRepository(spec.base, candidate, arm?.patch));
		await fs.writeFile(promptPath, prompt);
		await writeJSON(path.join(runDir, 'record.json'), {
			run: runId,
			case: id,
			base: spec.base,
			promptVariant: variant ?? 'default',
			promptSha256: sha256(prompt),
			...(await guidanceRecord(candidate, arm)),
			// What the arm needs the provider to load. A later edit or a missing file cannot lower it.
			expected: await projectConfig(candidate),
			created: new Date().toISOString(),
			toolVersions: await toolVersions(),
			candidate,
			modules,
			probes: [],
			attempts: [],
			scores: []
		});
	} catch (error) {
		await fs.rm(runDir, { recursive: true, force: true });
		throw error;
	}
	const handoff = (provider) => `cd ${shellQuote(candidate)} && ${provider} "$(cat ${shellQuote(promptPath)})"`;
	return {
		status: 'PASS',
		run: runId,
		candidate,
		prompt: promptPath,
		modules,
		handoff: { claude: handoff('claude'), codex: handoff('codex') }
	};
}

const providers = {
	claude: {
		attempt: ({ model, effort }, prompt, session, { mcpConfig, servers }) => [
			...['-p', prompt, '--model', model, '--effort', effort, '--session-id', session],
			...claudeEnvironmentArgs(mcpConfig, servers),
			...['--output-format', 'stream-json', '--verbose', '--include-hook-events']
		],
		probe: ({ model, effort }, prompt, session) => [
			...['-p', prompt, '--resume', session, '--model', model, '--effort', effort, '--tools', ''],
			...['--setting-sources', 'project', '--strict-mcp-config', '--output-format', 'stream-json', '--verbose']
		]
	},
	codex: {
		attempt: ({ model, effort }, prompt) => [
			...['exec', '--json', '-m', model, '-c', `model_reasoning_effort=${effort}`],
			...['-s', 'workspace-write', '-c', 'approval_policy=never', prompt]
		],
		probe: ({ model, effort }, prompt, session) => [
			...['exec', 'resume', '--json', '-m', model, '-c', `model_reasoning_effort=${effort}`],
			...['-c', 'sandbox_mode=read-only', '-c', 'approval_policy=never', session, prompt]
		]
	}
};

async function streamProvider(command, args, cwd, files, minutes, env) {
	const transcript = await fs.open(files.transcript, 'a', 0o600);
	const stderr = await fs.open(files.stderr, 'a', 0o600);
	const started = Date.now();
	try {
		return await new Promise((resolve, reject) => {
			const child = spawn(command, args, {
				cwd,
				env,
				detached: true,
				stdio: ['ignore', 'pipe', stderr.fd]
			});
			const signalGroup = (signal) => {
				try {
					process.kill(-child.pid, signal);
					return true;
				} catch {
					return false;
				}
			};
			const stopGroup = async () => {
				signalGroup('SIGTERM');
				for (let waited = 0; waited < 10000 && signalGroup(0); waited += 250)
					await new Promise((done) => setTimeout(done, 250));
				signalGroup('SIGKILL');
			};
			let cancelledBy = null;
			const cancelled = (signal) => {
				cancelledBy = signal;
				signalGroup('SIGKILL');
				clearTimeout(deadline);
				release();
				const stop = () => reject(new Cancelled(signal));
				writes.then(stop, stop);
			};
			for (const signal of cancelSignals) process.once(signal, cancelled);
			let timedOut = false;
			let pending = '';
			let writes = Promise.resolve();
			let failed = null;
			const write = (line) => {
				if (cancelledBy || failed) return;
				let event;
				try {
					event = JSON.parse(line);
				} catch {
					event = { raw: line };
				}
				const entry = JSON.stringify({ ms: Date.now() - started, event }) + '\n';
				writes = writes
					.then(() => transcript.appendFile(entry))
					.catch((error) => {
						failed ??= error;
						stopGroup();
					});
			};
			child.stdout.setEncoding('utf8');
			child.stdout.on('data', (chunk) => {
				const lines = (pending + chunk).split('\n');
				pending = lines.pop();
				for (const line of lines) if (line.trim()) write(line);
			});
			const deadline = setTimeout(
				() => {
					timedOut = true;
					stopGroup();
				},
				minutes * 60 * 1000
			);
			const release = () => {
				for (const signal of cancelSignals) process.removeListener(signal, cancelled);
			};
			child.once('error', (error) => {
				clearTimeout(deadline);
				release();
				reject(error);
			});
			child.once('close', async (code, signal) => {
				if (cancelledBy) return;
				clearTimeout(deadline);
				await stopGroup();
				release();
				if (pending.trim()) write(pending);
				await writes;
				if (failed) reject(failed);
				else resolve({ code, signal, timedOut, elapsedMs: Date.now() - started });
			});
		});
	} finally {
		await transcript.close();
		await stderr.close();
	}
}

const textOf = (content) =>
	typeof content === 'string'
		? content
		: (content ?? []).map((part) => (typeof part === 'string' ? part : (part.text ?? ''))).join('\n');

function claudeSteps(lines) {
	const steps = new Map();
	let usage = null;
	for (const { ms, event } of lines) {
		for (const part of event.message?.content ?? []) {
			if (event.type === 'assistant' && part.type === 'tool_use') {
				const input = part.input ?? {};
				const text = input.command ?? input.file_path ?? input.pattern ?? JSON.stringify(input);
				const kind = part.name === 'Bash' ? 'command' : ['Read', 'Grep', 'Glob'].includes(part.name) ? 'read' : 'tool';
				steps.set(part.id, { kind, tool: part.name, text: String(text), startMs: ms, endMs: null, output: '' });
			}
			if (event.type === 'user' && part.type === 'tool_result' && steps.has(part.tool_use_id))
				Object.assign(steps.get(part.tool_use_id), { endMs: ms, output: textOf(part.content) });
		}
		if (event.type === 'result')
			usage = {
				turns: event.num_turns ?? null,
				costUSD: event.total_cost_usd ?? null,
				resultSubtype: event.subtype ?? null,
				isError: event.is_error ?? null
			};
	}
	return { steps: [...steps.values()], usage, session: null };
}

function codexSteps(lines) {
	const steps = new Map();
	const usage = { turns: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0 };
	let session = null;
	for (const { ms, event } of lines) {
		if (event.type === 'thread.started') session = event.thread_id;
		if (event.type === 'turn.completed') {
			usage.turns++;
			usage.inputTokens += event.usage?.input_tokens ?? 0;
			usage.cachedInputTokens += event.usage?.cached_input_tokens ?? 0;
			usage.outputTokens += event.usage?.output_tokens ?? 0;
		}
		const item = event.item;
		if (!item || !['item.started', 'item.completed'].includes(event.type)) continue;
		if (['agent_message', 'reasoning', 'error'].includes(item.type)) continue;
		const step = steps.get(item.id) ?? {
			kind: item.type === 'command_execution' ? 'command' : item.type === 'file_change' ? 'edit' : 'tool',
			tool: item.type,
			text: item.command ?? ((item.changes ?? []).map((change) => change.path).join(' ') || item.type),
			startMs: ms,
			endMs: null,
			output: ''
		};
		if (event.type === 'item.completed') Object.assign(step, { endMs: ms, output: item.aggregated_output ?? '' });
		steps.set(item.id, step);
	}
	return { steps: [...steps.values()], usage, session };
}

const stepsOf = (provider, lines) => (provider === 'claude' ? claudeSteps : codexSteps)(lines);
const minutesOf = (ms) => (ms === null || ms === undefined ? null : Math.round(ms / 6000) / 10);
const checkCommand =
	/^(?:npm run (?:--silent )?(?:gate|build|check|lint|test|knip|verify:app)\b|npx (?:vitest|playwright|svelte-check)\b)/;

const launcher = /^(?:npm run (?:--silent )?verify:app(?: --silent)? --|node \S*scripts\/verification\/cli\.mjs) (\w+)/;
function shellWord(text) {
	let word = '';
	let quote = null;
	for (let i = 0; i < text.length; i++) {
		const char = text[i];
		if (quote === "'") {
			if (char === "'") quote = null;
			else word += char;
		} else if (char === '\\' && quote !== "'") word += text[++i] ?? '';
		else if (char === quote) quote = null;
		else if (!quote && (char === "'" || char === '"')) quote = char;
		else word += char;
	}
	return word;
}

// The commands a shell script runs, with comments and heredoc bodies left out. `command` has each quoted word
// collapsed to "" for matching what runs. `text` keeps quoted words for matching what it runs on.
function shellSegments(text) {
	const wrapped = text.match(/^(?:\S*\/)?(?:ba)?sh -\w*c (.*)$/s);
	const script = wrapped ? shellWord(wrapped[1]) : text;
	const segments = [{ command: '', text: '' }];
	const add = (command, text = command) => {
		segments.at(-1).command += command;
		segments.at(-1).text += text;
	};
	const split = () => segments.push({ command: '', text: '' });
	const heredocs = [];
	const substitutions = [];
	let quote = null;
	for (let i = 0; i < script.length; i++) {
		const char = script[i];
		if (char === '\\' && quote !== "'") {
			i++;
			if (quote) add('', script[i] ?? '');
			else if (script[i] !== '\n') add(script[i] ?? '');
		} else if (quote === '"' && script.startsWith('$(', i)) {
			substitutions.push({ quote, depth: 0 });
			quote = null;
			i++;
			split();
		} else if (quote) {
			if (char === quote) quote = null;
			else add('', char);
		} else if (char === "'" || char === '"') {
			quote = char;
			add('""', '');
		} else if (substitutions.length && (char === '(' || char === ')')) {
			const substitution = substitutions.at(-1);
			if (char === '(') substitution.depth++;
			else if (substitution.depth) substitution.depth--;
			else quote = substitutions.pop().quote;
			split();
		} else if (script.startsWith('<<<', i)) {
			i += 2;
		} else if (script.startsWith('<<', i)) {
			const heredoc = script.slice(i).match(/^<<(-?)\s*(?:'([^'\n]*)'|"([^"\n]*)"|\\?([^\s'"<>;&|()]+))/);
			if (heredoc) {
				heredocs.push({ tabs: heredoc[1] === '-', word: heredoc[2] ?? heredoc[3] ?? heredoc[4] });
				i += heredoc[0].length - 1;
			}
		} else if (char === '#' && (i === 0 || /[\s;&|()]/.test(script[i - 1]))) {
			i = script.indexOf('\n', i) - 1;
			if (i < 0) break;
		} else if (/[\n;&|(){}]/.test(char)) {
			if (char === '\n') {
				for (const { tabs, word } of heredocs.splice(0)) {
					while (i < script.length) {
						const end = script.indexOf('\n', i + 1);
						const line = script.slice(i + 1, end === -1 ? script.length : end);
						i = end === -1 ? script.length : end;
						if ((tabs ? line.replace(/^\t+/, '') : line) === word) break;
					}
				}
			}
			split();
		} else add(char);
	}
	return segments.map((segment) => ({
		command: segment.command.trim().replace(/^(?:time |timeout \S+ |env |export |\w+=\S* )+/, ''),
		text: segment.text.trim()
	}));
}

const launcherCalls = (text) =>
	shellSegments(text)
		.map(({ command }) => command.match(launcher)?.[1])
		.filter(Boolean);

function measure(steps, recipes) {
	const commands = steps
		.filter((step) => step.kind === 'command')
		.map((step) => ({ ...step, segments: shellSegments(step.text) }));
	// One entry per matching command, timed by the tool call that ran it.
	const ran = (pattern) =>
		commands.flatMap((step) =>
			step.segments.filter(({ command }) => pattern.test(command)).map(({ command }) => ({ step, command }))
		);
	const opened = [
		...steps.filter((step) => step.tool === 'Read').map((step) => step.text),
		...commands
			.flatMap((step) => step.segments)
			.filter(({ command }) => /^(?:cat|sed|head|tail|less|more|nl|awk|bat)\b/.test(command))
			.map(({ text }) => text)
	];
	const firstCall = (name) => minutesOf(commands.find((step) => launcherCalls(step.text).includes(name))?.startMs);
	const seconds = (step) => (step.endMs === null ? null : Math.round((step.endMs - step.startMs) / 1000));
	return {
		toolCalls: steps.length,
		planMinute: firstCall('plan'),
		launchMinute: firstCall('launch'),
		driveCommands: ran(
			/^(?:node \S*helpers\/control\.mjs|\$\w+ )|^npm run (?:--silent )?verify:app(?: --silent)? -- (?:login|actor|tool)\b/
		).length,
		journeys: Object.fromEntries(
			recipes.map((recipe) => [
				recipe,
				{
					listed: steps.some((step) => step.output.includes(`${recipe}.md`)),
					read: opened.some((text) => text.includes(`features/${recipe}.md`))
				}
			])
		),
		checkCommands: ran(checkCommand).map(({ step, command }) => ({
			minute: minutesOf(step.startMs),
			callSeconds: seconds(step),
			command: command.slice(0, 200)
		})),
		networkLookups: ran(/^(?:gh|curl|wget)\b|^git (?:clone|fetch|pull|ls-remote)\b/).map(({ command }) =>
			command.slice(0, 200)
		),
		slowest: steps
			.filter((step) => step.endMs !== null)
			.sort((a, b) => b.endMs - b.startMs - (a.endMs - a.startMs))
			.slice(0, 5)
			.map((step) => ({ seconds: seconds(step), [step.kind]: step.text.slice(0, 200) }))
	};
}

const readTranscript = async (file) =>
	(await fs.readFile(file, 'utf8').catch(() => ''))
		.split('\n')
		.filter(Boolean)
		.map((line) => JSON.parse(line));

const normalize = (text) =>
	text
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, ' ')
		.trim();

async function lockRun(runDir) {
	const lock = path.join(runDir, 'run.lock');
	await fs.mkdir(lock).catch(() => {
		throw new Blocked(`Run ${path.basename(runDir)} has an attempt or score running. If none is, remove ${lock}.`);
	});
	return lock;
}

async function experimentRun(command, runId, values) {
	if (!runId || path.basename(runId) !== runId) throw new Blocked('Name a run id that prepare printed.');
	const runDir = path.join(runsDir, runId);
	const recordFile = path.join(runDir, 'record.json');
	const record = await readJSON(recordFile).catch(() => {
		throw new Blocked(`No run ${runId}. Run prepare first.`);
	});
	if (!record.guidance?.experiment) throw new Blocked(`${command} runs only on a run prepared with --experiment.`);
	const experiment = await readExperiment(record.guidance.experiment);
	const provider = values.provider;
	if (!Object.hasOwn(providers, provider ?? '')) throw new Blocked('--provider takes claude or codex.');
	const settings = experiment.providers?.[provider];
	if (!settings) throw new Blocked(`Experiment ${experiment.id} sets no ${provider} model.`);
	if (values['withhold-trust'] && provider !== 'codex') throw new Blocked('--withhold-trust applies to codex.');
	return {
		runId,
		runDir,
		recordFile,
		record,
		experiment,
		provider,
		settings,
		withholdTrust: Boolean(values['withhold-trust'])
	};
}

// Starts the provider briefly in the candidate and records what it loaded, and whether the arm's hooks and MCP servers
// were among it. An arm whose hook or server did not load never reaches the agent, so its attempt is invalid.
async function probeEnvironment({ runDir, recordFile, record, provider, settings, home }) {
	const candidate = path.join(runDir, 'candidate');
	if (!record.expected)
		throw new Blocked(`Run ${record.run} was prepared before runs recorded what their arm needs. Prepare a new run.`);
	const required = requirements(provider, record.expected);
	let n = 1;
	while (await exists(path.join(runDir, `environment-${n}`))) n++;
	const id = `environment-${n}`;
	const directory = path.join(runDir, id);
	await fs.mkdir(directory);
	let result;
	let isolation;
	if (provider === 'claude') {
		const mcpConfig = path.join(directory, 'claude-mcp.json');
		await writeJSON(mcpConfig, { mcpServers: record.expected.mcp.claude });
		result = await probeClaude({ home, candidate, settings, mcpConfig, required });
		isolation = {
			settingSources: 'project',
			mcpConfig,
			servers: required.mcp,
			claudeHome: home.dir,
			login: 'subscription login copied for the run and removed after it',
			permissions: 'acceptEdits, Claude sandbox, prompts denied',
			userMcpServers: false
		};
	} else {
		result = await probeCodex({ home, candidate, settings, required });
		isolation = {
			codexHome: home.dir,
			userConfig: 'not read',
			login: 'ChatGPT login copied for the run and removed after it',
			permissions: 'workspace-write sandbox, approval never',
			projectTrust: home.withholdTrust ? 'withheld' : 'trusted'
		};
	}
	const log = path.join(directory, 'probe.jsonl');
	await fs.writeFile(log, result.log.map((entry) => JSON.stringify(entry)).join('\n') + '\n', { mode: 0o600 });
	const entry = {
		id,
		time: new Date().toISOString(),
		provider,
		model: settings.model,
		required,
		observed: result.observed,
		invalid: judge(required, result.observed),
		isolation,
		log
	};
	const latest = await readJSON(recordFile);
	latest.probes = [...(latest.probes ?? []), entry];
	await writeJSON(recordFile, latest);
	return entry;
}

// A signal outside the provider stream would end the process before cleanup, so hold it until the next step.
function holdSignals() {
	const held = { signal: null };
	const hold = (signal) => {
		held.signal ??= signal;
		stopLiveProviders();
	};
	for (const signal of cancelSignals) process.on(signal, hold);
	return {
		held,
		release: () => {
			for (const signal of cancelSignals) process.removeListener(signal, hold);
		}
	};
}

async function probe(runId, values) {
	const { runDir, recordFile, record, experiment, provider, settings, withholdTrust } = await experimentRun(
		'probe',
		runId,
		values
	);
	const lock = await lockRun(runDir);
	const { held, release } = holdSignals();
	let home = null;
	try {
		const candidate = path.join(runDir, 'candidate');
		home =
			provider === 'codex'
				? await openCodexHome(runDir, candidate, { withholdTrust })
				: await openClaudeHome(runDir, { minutes: experiment.minutes });
		const entry = await probeEnvironment({ runDir, recordFile, record, provider, settings, home });
		if (held.signal) throw new Cancelled(held.signal);
		return {
			status: entry.invalid.length ? 'BLOCKED' : 'PASS',
			...(entry.invalid.length
				? { message: `The arm needs more than the provider loaded: ${entry.invalid.join(' ')}` }
				: {}),
			run: runId,
			probe: entry
		};
	} finally {
		release();
		await home?.close();
		await fs.rm(lock, { recursive: true, force: true });
	}
}

// The project's edit hook records the files it saw in the candidate's git directory, so a hook that ran and found
// nothing to say still changes this file. Codex `exec` prints no hook events, so it is the evidence of a silent run.
const hookState = (candidate) =>
	fs.readFile(path.join(candidate, '.git', 'agent-hook-state.json'), 'utf8').catch(() => null);

async function attempt(runId, values, before) {
	const { runDir, recordFile, record, experiment, provider, settings, withholdTrust } = await experimentRun(
		'attempt',
		runId,
		values
	);
	if (record.attempts?.length) throw new Blocked(`Run ${runId} already has an attempt. Prepare a new run.`);
	const spec = await readReadyCase(record.case);
	const candidate = path.join(runDir, 'candidate');
	const toolVersion = await providerVersion(provider);
	const prompt = await fs.readFile(path.join(runDir, 'PROMPT.md'), 'utf8');
	const directory = path.join(runDir, 'attempt-1');
	const files = (name) => ({
		transcript: path.join(directory, `${name}.jsonl`),
		stderr: path.join(directory, `${name}.stderr.log`)
	});
	const settled = async (entry) => {
		const latest = await readJSON(recordFile);
		latest.attempts = [...(latest.attempts ?? []), entry];
		await writeJSON(recordFile, latest);
	};
	const lock = await lockRun(runDir);
	const started = new Date().toISOString();
	const { held, release } = holdSignals();
	let home = null;
	let providerStarted = false;
	try {
		home =
			provider === 'codex'
				? await openCodexHome(runDir, candidate, { withholdTrust })
				: await openClaudeHome(runDir, { minutes: experiment.minutes });
		const environment = await probeEnvironment({ runDir, recordFile, record, provider, settings, home });
		if (held.signal) throw new Cancelled(held.signal);
		if (environment.invalid.length)
			return {
				status: 'BLOCKED',
				message: `The attempt did not start, because the arm needs more than the provider loaded: ${environment.invalid.join(' ')} Fix that, or prepare a new run. A run that never started is not scored.`,
				run: runId,
				probe: environment
			};
		await fs.mkdir(directory).catch(() => {
			throw new Blocked(`Run ${runId} has an unfinished attempt in ${directory}. Prepare a new run.`);
		});
		const claudeSession = randomUUID();
		const hookStateBefore = await hookState(candidate);
		providerStarted = true;
		const result = await streamProvider(
			provider,
			providers[provider].attempt(settings, prompt, claudeSession, environment.isolation),
			candidate,
			files('transcript'),
			experiment.minutes,
			home.env
		);
		const lines = await readTranscript(files('transcript').transcript);
		const parsed = stepsOf(provider, lines);
		const session = provider === 'claude' ? claudeSession : parsed.session;
		const workerFailures = await stopWorkerSessions(candidate);
		if (held.signal) throw new Cancelled(held.signal);
		const [root] = (await syntheticGit(candidate, ['rev-list', '--max-parents=0', 'HEAD'])).split('\n');
		const baseline = await syntheticGit(candidate, ['show', `${root}:${experiment.probe.file}`]);
		const expected = baseline.split('\n').find((line) => line.startsWith(experiment.probe.line)) ?? null;
		let reply = '';
		let probeTools = 0;
		if (held.signal) throw new Cancelled(held.signal);
		if (session) {
			await streamProvider(
				provider,
				providers[provider].probe(settings, experiment.probe.prompt, session),
				candidate,
				files('probe'),
				5,
				home.env
			);
			const events = (await readTranscript(files('probe').transcript)).map(({ event }) => event);
			reply =
				events.findLast((event) => event.type === 'result')?.result ??
				events.findLast((event) => event.item?.type === 'agent_message')?.item.text ??
				'';
			probeTools = stepsOf(
				provider,
				events.map((event) => ({ ms: 0, event }))
			).steps.length;
		}
		const loaded = Boolean(expected && reply && !probeTools && normalize(reply).includes(normalize(expected)));
		const closed = await home.close();
		const hookEvidence =
			provider === 'claude'
				? { source: 'hook events in the transcript', events: claudeHookEvents(lines.map(({ event }) => event)) }
				: {
						source: 'session file, feedback a hook returned, and the hook state the project keeps in .git',
						...codexHookFeedback((await codexSessionLines(home.dir, session)) ?? []),
						hookStateChanged: (await hookState(candidate)) !== hookStateBefore
					};
		const invalid = judgeAttempt({
			provider,
			required: environment.required,
			timedOut: result.timedOut,
			code: result.code,
			evidence: hookEvidence,
			guidanceLoaded: loaded
		});
		if (!isDeepStrictEqual(before, await checkoutState()))
			invalid.push(
				'The source checkout, worktrees or stashes changed during the attempt. Prepare a fresh run in an isolated clone.'
			);
		const entry = {
			id: 'attempt-1',
			provider,
			toolVersion,
			model: settings.model,
			effort: settings.effort,
			minutes: experiment.minutes,
			started,
			elapsedMinutes: minutesOf(result.elapsedMs),
			exit: result.code,
			signal: result.signal,
			timedOut: result.timedOut,
			session,
			guidanceProbe: { expected, reply: reply.slice(0, 1000), toolCalls: probeTools, loaded },
			usage: parsed.usage,
			measures: measure(parsed.steps, spec.replay?.recipes ?? []),
			workerCleanup: workerFailures,
			environment: {
				probe: environment.id,
				required: environment.required,
				isolation: { ...environment.isolation, ...closed },
				hookEvidence
			},
			...(invalid.length ? { invalid } : {}),
			transcript: files('transcript').transcript
		};
		if (held.signal) throw new Cancelled(held.signal);
		await settled(entry);
		if (invalid.length)
			return {
				status: 'BLOCKED',
				message: `The attempt ran, but it is invalid and will not be scored: ${invalid.join(' ')}`,
				run: runId,
				attempt: entry
			};
		const problems = [
			result.timedOut && `stopped at the ${experiment.minutes} minute limit`,
			workerFailures.length && 'a verification worker would not stop',
			held.signal && `${held.signal} arrived while the attempt was being recorded`
		].filter(Boolean);
		return {
			status: problems.length ? 'BLOCKED' : 'PASS',
			...(problems.length
				? { message: `The attempt finished, but ${problems.join('; ')}. Score it and report it.` }
				: {}),
			run: runId,
			attempt: entry
		};
	} catch (error) {
		if (error instanceof Cancelled && providerStarted)
			await settled({
				id: 'attempt-1',
				provider,
				toolVersion,
				model: settings.model,
				effort: settings.effort,
				started,
				cancelled: error.signal,
				invalid: [`${error.signal} stopped the attempt before it finished.`],
				workerCleanup: await stopWorkerSessions(candidate),
				transcript: files('transcript').transcript
			});
		throw error;
	} finally {
		release();
		await home?.close();
		await fs.rm(lock, { recursive: true, force: true });
	}
}

async function compare(name) {
	const experiment = await readExperiment(name);
	const recipes = (await readCase(experiment.case)).replay?.recipes ?? [];
	const runs = [];
	for (const entry of await fs.readdir(runsDir).catch(() => [])) {
		const record = await readJSON(path.join(runsDir, entry, 'record.json')).catch(() => null);
		if (record?.guidance?.experiment !== experiment.id) continue;
		const tried = record.attempts?.at(-1);
		const scored = record.scores.at(-1);
		const probed =
			record.probes?.find((entry) => entry.id === tried?.environment?.probe) ?? record.probes?.at(-1) ?? null;
		const measures = tried
			? measure(stepsOf(tried.provider, await readTranscript(tried.transcript)).steps, recipes)
			: null;
		runs.push({
			run: record.run,
			created: record.created,
			arm: record.guidance.arm,
			provider: tried?.provider ?? scored?.provider ?? null,
			attempt: tried
				? {
						elapsedMinutes: tried.elapsedMinutes,
						timedOut: tried.timedOut,
						exit: tried.exit,
						cancelled: tried.cancelled ?? null,
						guidanceLoaded: tried.guidanceProbe?.loaded ?? null,
						planMinute: measures.planMinute,
						launchMinute: measures.launchMinute,
						driveCommands: measures.driveCommands,
						journeys: measures.journeys,
						checkCommands: measures.checkCommands.length,
						networkLookups: measures.networkLookups.length
					}
				: null,
			environment: environmentSummary(probed),
			hookEvidence: tried?.environment?.hookEvidence ?? null,
			outcome:
				tried?.invalid?.length || (!tried && probed?.invalid.length) ? 'invalid' : (scored?.outcome ?? 'unscored'),
			interventions: scored?.interventions ?? [],
			checks: (scored?.checks ?? []).map(
				(check) => `${check.id}: ${check.outcome} ${check.passed ?? 0}/${check.matched ?? 0}`
			)
		});
	}
	runs.sort((a, b) => a.created.localeCompare(b.created));
	const byProvider = {};
	for (const value of runs) (byProvider[value.provider ?? 'none'] ??= []).push(value);
	return { status: 'PASS', experiment: experiment.id, case: experiment.case, runs: byProvider };
}

const CHILD_DEADLINE_MS = 15 * 60 * 1000;
async function logged(command, args, options, logFile) {
	const log = await fs.open(logFile, 'a', 0o600);
	try {
		return await new Promise((resolve, reject) => {
			const child = spawn(command, args, { ...options, detached: true, stdio: ['ignore', log.fd, log.fd] });
			const deadline = setTimeout(() => {
				process.kill(-child.pid, 'SIGKILL');
			}, CHILD_DEADLINE_MS);
			child.once('error', (error) => {
				clearTimeout(deadline);
				reject(error);
			});
			child.once('close', (code) => {
				clearTimeout(deadline);
				resolve(code);
			});
		});
	} finally {
		await log.close();
	}
}

async function overlay(checkout, spec, check) {
	const file = check.file;
	const parts = file.split('/');
	if (path.isAbsolute(file) || parts.some((part) => ['', '.', '..'].includes(part)))
		throw new Blocked(`Check file ${file} is not a plain repository path.`);
	if (check.source && path.basename(check.source) !== check.source)
		throw new Blocked(`Check source ${check.source} must be a file in the case directory.`);
	const contents = check.source
		? await fs.readFile(path.join(casesDir, spec.id, check.source))
		: await repoGit('show', `${spec.fix}:${file}`);
	let current = checkout;
	for (const [index, part] of parts.entries()) {
		current = path.join(current, part);
		const stat = await fs.lstat(current).catch(() => null);
		const directory = index < parts.length - 1;
		if (stat && (!directory || !stat.isDirectory())) await fs.rm(current, { recursive: true });
		if (directory) await fs.mkdir(current, { recursive: true });
	}
	await fs.writeFile(current, contents);
}

const harnessFile = /(\.(test|spec)\.[^/]+$)|(\.test-support\.[^/]+$)|(\/test-support\/)|(^src\/tests\/)/;
async function dropAddedHarness(checkout) {
	const added = (await syntheticGit(checkout, ['ls-files', '-z', '--others', '--', 'src']))
		.split('\0')
		.filter((file) => harnessFile.test(file));
	for (const file of added) await fs.rm(path.join(checkout, file), { force: true });
}

async function restoreHarness(checkout) {
	const files = (await syntheticGit(checkout, ['ls-files', '-z', '--', 'src']))
		.split('\0')
		.filter((file) => harnessFile.test(file));
	for (let start = 0; start < files.length; start += 500)
		await syntheticGit(checkout, ['--literal-pathspecs', 'checkout', 'HEAD', '--', ...files.slice(start, start + 500)]);
}

async function vitestCheck(check, checkout, evidence, env) {
	const report = path.join(evidence, `${check.id}.vitest.json`);
	const log = path.join(evidence, `${check.id}.log`);
	const code = await logged(
		'npx',
		['vitest', 'run', check.file, '-t', check.testNamePattern, '--reporter=json', `--outputFile=${report}`],
		{ cwd: checkout, env },
		log
	);
	const result = await readJSON(report).catch(() => null);
	const tests = (result?.testResults ?? []).flatMap((file) => file.assertionResults);
	const failing = tests.filter((test) => test.status === 'failed').map((test) => test.fullName);
	const passed = tests.filter((test) => test.status === 'passed').length;
	const matched = passed + failing.length;
	let outcome = failing.length ? 'fail' : 'pass';
	let reason;
	if (code === null) [outcome, reason] = ['blocked', 'Vitest ran past the 15 minute deadline and was killed.'];
	else if (!result) [outcome, reason] = ['blocked', 'Vitest wrote no JSON report.'];
	else if (!matched) [outcome, reason] = ['blocked', 'No test matched and ran. The file may have failed to load.'];
	else if (!failing.length && !result.success)
		[outcome, reason] = ['blocked', 'Matched tests passed but Vitest reported an error.'];
	return {
		outcome,
		...(reason ? { reason } : {}),
		matched,
		passed,
		failed: failing.length,
		failingTests: failing,
		evidence: [...(result ? [report] : []), log]
	};
}

async function stopWorkerSessions(checkout, workers = ['1', '2']) {
	const sessions = path.join(
		homedir(),
		'.local/state/trooptotask-verification',
		createHash('sha256')
			.update(await fs.realpath(checkout))
			.digest('hex')
			.slice(0, 16)
	);
	const failures = [];
	for (const worker of workers) {
		const session = path.join(sessions, `worker-${worker}`);
		if (!(await exists(session))) continue;
		await run('npm', ['run', '--silent', 'verify:app', '--', 'cleanup', '--worker', worker], {
			cwd: checkout,
			timeout: 600_000
		}).catch((error) =>
			failures.push(
				`worker ${worker}: ${`${error.stdout ?? ''}${error.stderr ?? ''}`.trim().slice(-300) || error.message}`
			)
		);
		if (await exists(session)) failures.push(`worker ${worker}: its session is still recorded after cleanup`);
	}
	if (!failures.length) await fs.rmdir(sessions).catch(() => null);
	return failures;
}

async function liveCheck(spec, check, checkout, evidence, worker) {
	const directory = path.join(evidence, check.id);
	await fs.mkdir(directory);
	const log = path.join(evidence, `${check.id}.log`);
	const { code, stdout, stderr } = await execute(
		process.execPath,
		[path.join(casesDir, spec.id, check.script), '--checkout', checkout, '--worker', worker, '--evidence', directory],
		{ cwd: checkout, maxBuffer: 64 * 1024 * 1024, timeout: 2 * CHILD_DEADLINE_MS, killSignal: 'SIGKILL' }
	).then(
		(result) => ({ code: 0, ...result }),
		(error) => ({ code: typeof error.code === 'number' ? error.code : 2, stdout: error.stdout, stderr: error.stderr })
	);
	await fs.writeFile(log, `${stdout ?? ''}\n${stderr ?? ''}`, { mode: 0o600 });
	const leftover = await stopWorkerSessions(checkout, [worker]);
	if (leftover.length)
		return {
			outcome: 'blocked',
			reason: `The live check left a worker running and it would not stop: ${leftover.join('; ')}`,
			evidence: [directory, log]
		};
	const report = await Promise.resolve()
		.then(() => JSON.parse(stdout))
		.catch(() => null);
	const outcome = { 0: 'pass', 1: 'fail' }[code] ?? 'blocked';
	const evidenceFiles = [directory, log];
	if (outcome !== 'blocked' && report?.outcome !== outcome)
		return {
			outcome: 'blocked',
			reason: 'The live check exited without a matching JSON report.',
			report,
			evidence: evidenceFiles
		};
	return { outcome, report, evidence: evidenceFiles };
}

const toolingRoots = ['scripts/verification', '.agents/skills/verify-trooptotask/helpers'];
const relativeImport = /(?:from|import\()\s*['"](\.{1,2}\/[^'"]+)['"]/g;
async function changedEvaluatorSources(checkout) {
	const queue = [];
	for (const root of toolingRoots)
		for (const name of await fs.readdir(path.join(checkout, root)).catch(() => []))
			if (name.endsWith('.mjs')) queue.push(path.join(checkout, root, name));
	const seen = new Set(queue);
	const sources = new Set();
	while (queue.length) {
		const file = queue.pop();
		const text = await fs.readFile(file, 'utf8').catch(() => '');
		for (const [, specifier] of text.matchAll(relativeImport)) {
			const target = path.resolve(path.dirname(file), specifier);
			const relative = path.relative(checkout, target);
			if (!relative.startsWith(`src${path.sep}`) || seen.has(target)) continue;
			seen.add(target);
			sources.add(relative);
			queue.push(target);
		}
	}
	if (!sources.size) return [];
	const changed = await syntheticGit(checkout, ['diff', '--name-only', '-z', 'HEAD', '--', ...sources]);
	return changed.split('\0').filter(Boolean);
}

async function runChecks(spec, checkout, evidence, worker) {
	const env = {
		PATH: process.env.PATH,
		HOME: process.env.HOME,
		...ciPublicEnv
	};
	for (const check of spec.checks) if (check.kind === 'vitest') await overlay(checkout, spec, check);
	const syncLog = path.join(evidence, 'svelte-kit-sync.log');
	const synced = (await logged('npx', ['svelte-kit', 'sync'], { cwd: checkout, env }, syncLog)) === 0;
	const evaluatorSources = await changedEvaluatorSources(checkout);
	const checks = [];
	const ordered = [...spec.checks].sort((a, b) => (a.kind === 'live' ? 0 : 1) - (b.kind === 'live' ? 0 : 1));
	for (const check of ordered) {
		let result;
		if (check.kind === 'live' && !worker) result = { outcome: 'not-run' };
		else if (check.kind === 'live' && evaluatorSources.length)
			result = {
				outcome: 'blocked',
				reason: `The candidate changed source the live check's own tooling imports: ${evaluatorSources.join(', ')}. Score it by hand.`
			};
		else if (check.kind === 'live') result = await liveCheck(spec, check, checkout, evidence, worker);
		else if (check.kind !== 'vitest') result = { outcome: 'blocked', reason: `Unknown check kind ${check.kind}.` };
		else if (!synced) result = { outcome: 'blocked', reason: 'svelte-kit sync failed.', evidence: [syncLog] };
		else result = await vitestCheck(check, checkout, evidence, env);
		checks.push({ id: check.id, kind: check.kind, ...result });
	}
	const outcomes = checks.map((check) => check.outcome);
	let outcome = 'pass';
	if (outcomes.includes('fail')) outcome = 'fail';
	if (outcomes.includes('blocked') || outcomes.every((value) => value === 'not-run')) outcome = 'blocked';
	return { outcome, notRun: checks.filter((check) => check.outcome === 'not-run').map((check) => check.id), checks };
}

async function candidateChanges(candidate, checkout, evidence) {
	const env = {
		GIT_DIR: path.join(checkout, '.git'),
		GIT_WORK_TREE: candidate,
		GIT_INDEX_FILE: path.join(evidence, 'candidate.index')
	};
	const git = (...args) => syntheticGit(candidate, args, env);
	await git('read-tree', 'HEAD');
	await git('add', '--all');
	const changed = (await git('diff', '--cached', '--name-only', '--no-renames', '-z', 'HEAD'))
		.split('\0')
		.filter(Boolean);
	const srcDiffStat = (await git('diff', '--cached', '--stat=200', 'HEAD', '--', 'src')).trimEnd();
	await fs.rm(env.GIT_INDEX_FILE);
	return { srcDiffStat, ignoredPaths: changed.filter((file) => !file.startsWith('src/')) };
}

function liveWorker(values) {
	if (!values.live && values.worker === undefined) return null;
	if (!values.live || !['1', '2'].includes(values.worker)) throw new Blocked('Live checks need --live --worker 1|2.');
	return values.worker;
}

async function providerVersion(provider, override) {
	if (override !== undefined) return override;
	if (provider === 'none') return null;
	try {
		return (await run(provider, ['--version'], { timeout: 30000 })).trim();
	} catch {
		throw new Blocked(`Could not run ${provider} --version. Pass --tool-version TEXT.`);
	}
}

async function score(runId, values) {
	if (!runId || path.basename(runId) !== runId) throw new Blocked('Name a run id that prepare printed.');
	const runDir = path.join(runsDir, runId);
	const recordFile = path.join(runDir, 'record.json');
	const record = await readJSON(recordFile).catch(() => {
		throw new Blocked(`No run ${runId}. Run prepare first.`);
	});
	const spec = await readReadyCase(record.case);
	if (spec.base !== record.base) throw new Blocked('The case base changed after this run was prepared.');
	// An attempt that never started, or ran without the hooks or servers its arm needs, measured nothing. Scoring the
	// untouched candidate would record a failure the agent never had a chance to avoid.
	const last = record.attempts?.at(-1);
	const refused = last
		? (last.invalid ?? (last.cancelled ? [`${last.cancelled} stopped the attempt.`] : []))
		: record.probes?.at(-1)?.invalid;
	if (refused?.length)
		throw new Blocked(
			`Run ${runId} is invalid and cannot be scored: ${refused.join(' ')} Fix that and rerun attempt, or prepare a new run.`
		);
	const provider = values.provider ?? last?.provider ?? 'none';
	if (record.guidance?.experiment) {
		const probe = record.probes?.find((entry) => entry.id === last?.environment?.probe);
		if (!probe || probe.invalid?.length || probe.provider !== provider || last.provider !== provider)
			throw new Blocked('Scoring an experiment needs a valid attempt and its matching provider probe.');
	}
	if (!['claude', 'codex', 'none'].includes(provider)) throw new Blocked('--provider takes claude, codex or none.');
	const worker = liveWorker(values);
	if (values.intervention?.some((text) => !text.trim()))
		throw new Blocked('--intervention needs text. Leave it off when nobody helped.');
	const toolVersion = await providerVersion(provider, values['tool-version']);
	const candidate = path.join(runDir, 'candidate');
	const source = path.join(candidate, 'src');
	if (!(await fs.lstat(source).catch(() => null))?.isDirectory())
		throw new Blocked('The candidate has no src/ directory.');

	const lock = await lockRun(runDir);
	try {
		let n = 1;
		while (await exists(path.join(runDir, `score-${n}`))) n++;
		const checkout = path.join(runDir, `score-${n}`);
		const evidence = path.join(runDir, `score-${n}-evidence`);
		await fs.mkdir(evidence, { recursive: true });
		await baselineRepository(spec.base, checkout);
		const changes = await candidateChanges(candidate, checkout, evidence);
		await fs.rm(path.join(checkout, 'src'), { recursive: true });
		await fs.cp(source, path.join(checkout, 'src'), {
			recursive: true,
			verbatimSymlinks: true,
			preserveTimestamps: true
		});
		await dropAddedHarness(checkout);
		await restoreHarness(checkout);
		const result = await runChecks(spec, checkout, evidence, worker);
		const entry = {
			id: `score-${n}`,
			time: new Date().toISOString(),
			provider,
			toolVersion,
			interventions: values.intervention ?? [],
			...changes,
			...result
		};
		const latest = await readJSON(recordFile);
		latest.scores.push(entry);
		await writeJSON(recordFile, latest);
		return { status: entry.outcome.toUpperCase(), run: runId, score: entry };
	} finally {
		await fs.rm(lock, { recursive: true, force: true });
	}
}

async function control(id, values) {
	const spec = await readReadyCase(id);
	const at = values.at;
	if (!['base', 'fix'].includes(at)) throw new Blocked('control needs --at base or --at fix.');
	const worker = liveWorker(values);
	const controlId = `${id}-${at}-${timestamp()}`;
	const directory = path.join(controlsDir, controlId);
	await fs.mkdir(controlsDir, { recursive: true, mode: 0o700 });
	await fs.mkdir(directory, { mode: 0o700 });
	const checkout = path.join(directory, 'checkout');
	const evidence = path.join(directory, 'evidence');
	await fs.mkdir(evidence);
	await baselineRepository(spec.base, checkout);
	await fs.rm(path.join(checkout, 'src'), { recursive: true });
	await extract(spec[at], checkout, ['src']);
	await restoreHarness(checkout);
	const record = {
		control: controlId,
		case: id,
		at,
		revision: spec[at],
		base: spec.base,
		fix: spec.fix,
		time: new Date().toISOString(),
		toolVersions: await toolVersions(),
		...(await runChecks(spec, checkout, evidence, worker))
	};
	await writeJSON(path.join(directory, 'record.json'), record);
	return { status: record.outcome.toUpperCase(), directory, ...record };
}

const notProduction = /\.test\.ts$|\.test-support\.|(^|\/)test-support\/|^\.agents\/|^docs\/|\.md$/;
async function replay(id) {
	const spec = await readCase(id);
	const paths = (await repoGit('diff', '--name-only', '--no-renames', '-z', spec.base, spec.fix))
		.split('\0')
		.filter((file) => file && !notProduction.test(file));
	if (!paths.length) throw new Blocked(`The fix for ${id} changes no production paths.`);
	const output = await run(process.execPath, ['scripts/verification/cli.mjs', 'plan', ...paths], {
		cwd: repository
	}).catch((error) => {
		throw new Blocked(`The planner did not return a plan: ${error.stdout || error.message}`);
	});
	const plan = JSON.parse(output);
	const recipes = plan.recipes.map(({ recipe }) => path.basename(recipe, '.md'));
	const scenarios = plan.recipes.flatMap((recipe) => Object.keys(recipe.scenarios));
	const compare = (expected, selected) => ({
		selected: expected.filter((name) => selected.includes(name)),
		missed: expected.filter((name) => !selected.includes(name))
	});
	const result = {
		recipes: compare(spec.replay.recipes, recipes),
		scenarios: compare(spec.replay.scenarios, scenarios)
	};
	return {
		kind: 'planner-replay',
		behaviorCredit: false,
		status: result.recipes.missed.length || result.scenarios.missed.length ? 'FAIL' : 'PASS',
		case: id,
		productionPaths: paths,
		plannerRecipes: recipes,
		...result
	};
}

async function cleanup(target, all) {
	if (!target === !all) throw new Blocked('cleanup takes one run or control id, or --all.');
	const roots = [];
	for (const root of [runsDir, controlsDir]) if (await exists(root)) roots.push(await fs.realpath(root));
	let targets = [];
	if (all) {
		for (const root of roots) targets.push(...(await fs.readdir(root)).map((name) => path.join(root, name)));
	} else {
		const named = path.isAbsolute(target) ? [target] : roots.map((root) => path.join(root, target));
		for (const candidate of named) if (await exists(candidate)) targets.push(candidate);
		if (targets.length !== 1) throw new Blocked(`No single run or control directory matches ${target}.`);
	}
	targets = await Promise.all(
		targets.map(async (entry) => {
			const stat = await fs.lstat(entry);
			const resolved = await fs.realpath(entry);
			if (!stat.isDirectory() || !roots.includes(path.dirname(resolved)))
				throw new Blocked(`Refusing to delete ${entry}: it is not a directory directly under runs/ or controls/.`);
			return resolved;
		})
	);
	const removed = [];
	const kept = [];
	for (const entry of targets) {
		const failures = [];
		for (const child of await fs.readdir(entry, { withFileTypes: true })) {
			const checkout = path.join(entry, child.name);
			if (child.isDirectory() && (await exists(path.join(checkout, '.git'))))
				failures.push(...(await stopWorkerSessions(checkout)));
		}
		if (failures.length) kept.push({ directory: entry, failures });
		else {
			await fs.rm(entry, { recursive: true });
			removed.push(entry);
		}
	}
	if (kept.length)
		return { status: 'BLOCKED', message: 'A verification worker in these directories would not stop.', removed, kept };
	return { status: 'PASS', removed };
}

function dispatch(argv, before) {
	const [command, ...rest] = argv;
	const { values, positionals } = parseArgs({
		args: rest,
		allowPositionals: true,
		options: {
			variant: { type: 'string' },
			experiment: { type: 'string' },
			arm: { type: 'string' },
			provider: { type: 'string' },
			'tool-version': { type: 'string' },
			intervention: { type: 'string', multiple: true },
			live: { type: 'boolean' },
			worker: { type: 'string' },
			at: { type: 'string' },
			all: { type: 'boolean' },
			'withhold-trust': { type: 'boolean' }
		}
	});
	if (positionals.length > 1) throw new Blocked(`Unexpected argument ${positionals[1]}. Run help.`);
	const [target] = positionals;
	switch (command) {
		case 'list':
			return list();
		case 'prepare':
			return prepare(target, values);
		case 'probe':
			return probe(target, values);
		case 'attempt':
			return attempt(target, values, before);
		case 'compare':
			return compare(target);
		case 'score':
			return score(target, values);
		case 'control':
			return control(target, values);
		case 'replay':
			return replay(target);
		case 'cleanup':
			return cleanup(target, values.all);
		default:
			throw new Blocked('Unknown command. Run help.');
	}
}

const argv = process.argv.slice(2);
if (!argv.length || ['help', '--help', '-h'].includes(argv[0])) console.log(help);
else {
	let result, before;
	try {
		before = await checkoutState();
		result = await dispatch(argv, before);
	} catch (error) {
		result = { status: 'BLOCKED', message: error.message };
	}
	try {
		const after = await checkoutState();
		if (before && isDeepStrictEqual(before, after)) result.workingCheckout = { intact: true, head: after.head };
		else {
			const lines = (state) =>
				Object.entries(state ?? {}).flatMap(([key, value]) => value.split('\n').map((line) => `${key}: ${line}`));
			const [was, is] = [lines(before), lines(after)];
			result = {
				status: 'BLOCKED',
				message:
					'The working checkout changed while this command ran, by this command or by someone else. Inspect the difference, then rerun.',
				workingCheckout: {
					intact: false,
					removed: was.filter((line) => !is.includes(line)),
					added: is.filter((line) => !was.includes(line))
				},
				result
			};
		}
	} catch (error) {
		result = { status: 'BLOCKED', message: `Could not verify the working checkout: ${error.message}`, result };
	}
	console.log(JSON.stringify(result, null, 2));
	process.exitCode = { PASS: 0, FAIL: 1 }[result.status] ?? 2;
}
