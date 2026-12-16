#!/usr/bin/env node
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs, promisify } from 'node:util';

const here = path.dirname(fileURLToPath(import.meta.url));
const repository = await fs.realpath(path.resolve(here, '../..'));
const casesDir = path.join(here, 'cases');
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
prepare CASE [--variant NAME]
                      Make an isolated pre-fix candidate checkout and print the handoff for Claude or Codex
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
async function baselineRepository(base, dir) {
	await fs.mkdir(dir);
	await extract(base, dir);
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

async function prepare(id, variant) {
	const spec = await readReadyCase(id);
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
		({ modules } = await baselineRepository(spec.base, candidate));
		await fs.writeFile(promptPath, prompt);
		await writeJSON(path.join(runDir, 'record.json'), {
			run: runId,
			case: id,
			base: spec.base,
			promptVariant: variant ?? 'default',
			promptSha256: createHash('sha256').update(prompt).digest('hex'),
			created: new Date().toISOString(),
			toolVersions: await toolVersions(),
			candidate,
			modules,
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
	const provider = values.provider ?? 'none';
	if (!['claude', 'codex', 'none'].includes(provider)) throw new Blocked('--provider takes claude, codex or none.');
	const worker = liveWorker(values);
	if (values.intervention?.some((text) => !text.trim()))
		throw new Blocked('--intervention needs text. Leave it off when nobody helped.');
	const toolVersion = await providerVersion(provider, values['tool-version']);
	const candidate = path.join(runDir, 'candidate');
	const source = path.join(candidate, 'src');
	if (!(await fs.lstat(source).catch(() => null))?.isDirectory())
		throw new Blocked('The candidate has no src/ directory.');

	const lock = path.join(runDir, 'score.lock');
	await fs.mkdir(lock).catch(() => {
		throw new Blocked(`Run ${runId} is already being scored. If no score is running, remove ${lock}.`);
	});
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

function dispatch(argv) {
	const [command, ...rest] = argv;
	const { values, positionals } = parseArgs({
		args: rest,
		allowPositionals: true,
		options: {
			variant: { type: 'string' },
			provider: { type: 'string' },
			'tool-version': { type: 'string' },
			intervention: { type: 'string', multiple: true },
			live: { type: 'boolean' },
			worker: { type: 'string' },
			at: { type: 'string' },
			all: { type: 'boolean' }
		}
	});
	if (positionals.length > 1) throw new Blocked(`Unexpected argument ${positionals[1]}. Run help.`);
	const [target] = positionals;
	switch (command) {
		case 'list':
			return list();
		case 'prepare':
			return prepare(target, values.variant);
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
		result = await dispatch(argv);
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
