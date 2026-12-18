import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, linkSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const help = `Runs npm run agent:check from Claude Code and Codex hooks (.claude/settings.json, .codex/hooks.json).

  node scripts/agent-hook.mjs edit   after each edit or shell command
  node scripts/agent-hook.mjs stop   when the agent tries to finish

edit checks the files whose size or modification time changed since the last check, whichever tool changed them, and
tells the agent about FAIL and ADVISORY results once per change. stop checks anything still unchecked, then runs
agent:check --handoff once per state of the checkout and asks the agent to continue when something failed or could not
run. It never blocks twice in a row. It checks the checkout the agent is working in, from the hook input's cwd, and does
nothing outside a checkout with scripts/agent-check.mjs. Results and a lock live in that worktree's git directory, so
worktrees run apart.

Claude Code reads .claude/settings.json in each worktree. Codex reads .codex/hooks.json from the main checkout for every
linked worktree, and skips it without a warning until someone trusts it with /hooks there, again after it changes.

  git config trooptotask.agentHooks false     turn the hooks off for every worktree of this clone
  git config --unset trooptotask.agentHooks   turn them back on`;

const listed = 8;
// Ten and twenty seconds under the hook timeouts in .claude/settings.json and .codex/hooks.json, so a result always
// arrives before the client gives up on the hook.
const budget = { edit: 140_000, stop: 580_000 };
const event = process.argv[2];
const deadline = Date.now() + (budget[event] ?? 0);
const left = () => deadline - Date.now();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let root = process.cwd();

// Runs a command in its own process group, so a timeout also stops whatever it started, such as an fsmonitor helper.
function run(command, args, { cwd = root, reserve = 0 } = {}) {
	const timeout = Math.max(1_000, left() - reserve);
	return new Promise((resolve) => {
		const child = spawn(command, args, { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
		let stdout = '';
		let stderr = '';
		let timedOut = false;
		child.stdout.on('data', (chunk) => (stdout += chunk));
		child.stderr.on('data', (chunk) => (stderr += chunk));
		const timer = setTimeout(() => {
			timedOut = true;
			try {
				process.kill(-child.pid, 'SIGKILL');
			} catch {
				// It already exited.
			}
		}, timeout);
		const finish = (code, error) => {
			clearTimeout(timer);
			resolve({ code, stdout, stderr, error, timedOut, timeout });
		};
		child.on('error', (error) => finish(null, error));
		child.on('close', (code) => finish(code));
	});
}

async function git(...args) {
	const { code, stdout, stderr, error, timedOut } = await run('git', ['-c', 'core.quotePath=false', ...args]);
	if (code === 0) return stdout;
	throw new Error(timedOut ? `git ${args[0]} timed out` : (error?.message ?? stderr.trim().split('\n')[0]));
}

async function disabled() {
	try {
		return (await git('config', '--type=bool', '--get', 'trooptotask.agentHooks')).trim() === 'false';
	} catch {
		return false;
	}
}

// Files that differ from HEAD, each with a signature that changes whenever a tool rewrites the file.
async function dirtyFiles() {
	const entries = (await git('status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames'))
		.split('\0')
		.filter(Boolean)
		.map((entry) => entry.slice(3));
	return new Map(
		entries.map((file) => {
			const stat = statSync(path.join(root, file), { throwIfNoEntry: false });
			return [file, stat?.isFile() ? `${stat.mtimeMs}:${stat.size}` : 'gone'];
		})
	);
}

// The holder touches the lock every few seconds, so a lock left by a killed hook goes stale without trusting process
// ids, which the system reuses.
const staleAfter = 30_000;
const age = (file) => Date.now() - statSync(file).mtimeMs;

function tryLock(file, token) {
	try {
		writeFileSync(file, token, { flag: 'wx' });
		return true;
	} catch (error) {
		if (error.code !== 'EEXIST') throw error;
		return false;
	}
}

// Moves a stale lock aside, and puts it back if another hook replaced it with a live one in the meantime. Files offer no
// compare-and-swap, so a third hook taking the lock inside that window can still overlap one check with another. That
// needs a lock abandoned by a killed hook and three hooks within milliseconds, and it only repeats a check: the state
// file is a cache of what was already checked.
function breakStale(file, token) {
	const aside = `${file}.${token}`;
	try {
		if (age(file) < staleAfter) return;
		renameSync(file, aside);
	} catch (error) {
		if (error.code === 'ENOENT') return;
		throw error;
	}
	try {
		if (age(aside) < staleAfter) linkSync(aside, file);
	} catch (error) {
		if (error.code !== 'EEXIST') throw error;
	}
	rmSync(aside, { force: true });
}

const busy = Symbol('busy');

// Runs body while holding the lock, or returns busy when another hook still holds it after wait milliseconds.
async function withLock(file, wait, body) {
	const token = randomUUID();
	const giveUp = Date.now() + wait;
	while (!tryLock(file, token)) {
		breakStale(file, token);
		if (Date.now() > giveUp) return busy;
		await sleep(100);
	}
	const heartbeat = setInterval(() => {
		try {
			utimesSync(file, new Date(), new Date());
		} catch {
			// The lock is released in finally below.
		}
	}, 5_000);
	try {
		return await body();
	} finally {
		clearInterval(heartbeat);
		try {
			if (readFileSync(file, 'utf8') === token) rmSync(file);
		} catch {
			// Already gone.
		}
	}
}

async function agentCheck(args) {
	if (left() < 10_000) return { status: 'blocked', message: 'no time was left in this hook' };
	const { stdout, error, timedOut, timeout } = await run(
		process.execPath,
		['scripts/agent-check.mjs', '--json', ...args],
		{ reserve: 5_000 }
	);
	try {
		return JSON.parse(stdout);
	} catch {
		return {
			status: 'blocked',
			message: timedOut ? `timed out after ${Math.round(timeout / 1000)}s` : (error?.message ?? 'no result')
		};
	}
}

function lines(result, { advisories }) {
	if (!result.checks) return [`UNAVAILABLE agent:check: ${result.message}`];
	return result.checks.flatMap((check) =>
		check.status === 'unavailable'
			? [`UNAVAILABLE ${check.id}: ${check.reason.split('\n')[0]} Run it yourself: ${check.command}`]
			: check.findings
					.filter((finding) => advisories || finding.severity === 'error')
					.map((finding) => {
						const at = finding.path ? ` ${finding.path}${finding.line ? `:${finding.line}` : ''}` : '';
						const tag = finding.severity === 'error' ? 'FAIL' : 'ADVISORY';
						return `${tag} ${check.id}${at} ${finding.rule ? `${finding.rule}: ` : ''}${finding.message}`;
					})
	);
}

function summary(found) {
	const shown = found.slice(0, listed);
	if (found.length > listed) shown.push(`... and ${found.length - listed} more`);
	return shown.join('\n');
}

const fails = (check, file) => check.findings.some((finding) => finding.severity === 'error' && finding.path === file);

// Checks the files changed since the last check and remembers which check failed which file. A file counts as checked
// only when every check ran, and a failure stays until its own check runs again.
async function checkEdits(state) {
	const dirty = await dirtyFiles();
	const changed = [...dirty].filter(([file, signature]) => state.files[file] !== signature).map(([file]) => file);
	const result = changed.length ? await agentCheck(['--', ...changed]) : { checks: [] };
	const ran = new Map(
		(result.checks ?? []).filter((check) => check.status !== 'unavailable').map((check) => [check.id, check])
	);
	const complete = result.checks?.length === ran.size;
	const previous = state.files;
	state.files = Object.fromEntries(
		[...dirty]
			.map(([file, signature]) => [file, complete || !changed.includes(file) ? signature : previous[file]])
			.filter(([, signature]) => signature !== undefined)
	);
	state.failing = state.failing.filter(
		({ check, file }) => dirty.has(file) && !(changed.includes(file) && ran.has(check))
	);
	for (const check of ran.values())
		for (const file of changed) if (fails(check, file)) state.failing.push({ check: check.id, file });
	return { found: changed.length ? lines(result, { advisories: true }) : [], changed, dirty };
}

async function handoffBase() {
	for (const ref of ['origin/main', 'main']) {
		try {
			await git('rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
			return ref;
		} catch {
			// Try the next candidate.
		}
	}
	return null;
}

async function stop(state) {
	const { found, dirty } = await checkEdits(state);
	const key = JSON.stringify([(await git('rev-parse', 'HEAD')).trim(), [...dirty].sort()]);
	if (key === state.stopKey) return [];
	state.stopKey = key;
	const report = found.filter((line) => line.startsWith('UNAVAILABLE'));
	const base = await handoffBase();
	if (!base)
		report.push(
			'UNAVAILABLE handoff: no origin/main or main to compare with. Run npm run --silent agent:check -- --handoff --base <branch>'
		);
	else if (dirty.size || (await git('rev-list', '--count', `${base}..HEAD`)).trim() !== '0') {
		const result = await agentCheck(['--handoff', '--base', base]);
		report.push(...lines(result, { advisories: false }));
		// Handoff reruns every edit check on every changed file. A failure stays only while its check still fails the
		// file or could not run.
		if (result.checks) {
			const checks = new Map(result.checks.map((check) => [check.id, check]));
			state.failing = state.failing.filter(({ check, file }) => {
				const rerun = checks.get(check);
				return rerun && (rerun.status === 'unavailable' || fails(rerun, file));
			});
		}
	}
	for (const { check, file } of state.failing)
		if (!report.some((line) => line.includes(` ${file}`)))
			report.push(`FAIL ${check} ${file} still fails agent:check.`);
	return report;
}

async function main(input) {
	if (event === 'stop' && input?.stop_hook_active === true) return null;
	const statePath = path.resolve(root, (await git('rev-parse', '--git-path', 'agent-hook-state.json')).trim());
	// An edit hook gives up quickly, since stop checks whatever it skipped. Stop waits while it still has time to check.
	const wait = Math.min(event === 'edit' ? 20_000 : Infinity, left() - 120_000);
	const output = await withLock(`${statePath}.lock`, wait, async () => {
		let saved = {};
		try {
			saved = JSON.parse(readFileSync(statePath, 'utf8')) ?? {};
		} catch {
			// First run in this worktree.
		}
		const state = {
			files: saved.files ?? {},
			failing: Array.isArray(saved.failing)
				? saved.failing.filter((entry) => typeof entry?.check === 'string' && typeof entry?.file === 'string')
				: [],
			stopKey: saved.stopKey ?? null
		};
		let message = null;
		if (event === 'edit') {
			const { found, changed } = await checkEdits(state);
			if (found.length)
				message = {
					hookSpecificOutput: {
						hookEventName: 'PostToolUse',
						additionalContext: `npm run agent:check on ${changed.join(', ')}:\n${summary(found)}\nFix each FAIL. Read each ADVISORY. Rerun: npm run --silent agent:check -- <paths>`
					}
				};
		} else {
			const found = await stop(state);
			if (found.length)
				message = {
					decision: 'block',
					reason: `Before finishing, npm run agent:check --handoff reported:\n${summary(found)}\nFix each FAIL, or say why it cannot be fixed. This reminder runs once per change.`
				};
		}
		writeFileSync(statePath, JSON.stringify(state));
		return message;
	});
	// A hook that could not take the lock cannot record a reminder either, so it stays silent rather than block again.
	return output === busy ? null : output;
}

if (event !== 'edit' && event !== 'stop') {
	console.log(help);
	process.exitCode = event === '--help' || event === '-h' ? 0 : 2;
} else {
	try {
		let input = null;
		try {
			input = JSON.parse(readFileSync(0, 'utf8'));
		} catch {
			// The hook input is optional. Only cwd and stop_hook_active are read from it.
		}
		const cwd = typeof input?.cwd === 'string' ? input.cwd : process.cwd();
		const top = await run('git', ['rev-parse', '--show-toplevel'], { cwd });
		if (top.error) throw top.error;
		root = top.code === 0 ? top.stdout.trim() : '';
		if (root && existsSync(path.join(root, 'scripts/agent-check.mjs')) && !(await disabled())) {
			const output = await main(input);
			if (output) console.log(JSON.stringify(output));
		}
	} catch (error) {
		console.error(
			`agent hook could not run: ${String(error.message).split('\n')[0]} Run npm run --silent agent:check yourself.`
		);
		process.exitCode = 1;
	}
}
