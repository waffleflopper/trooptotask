import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { linkSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const help = `Runs npm run agent:check from Claude Code and Codex hooks (.claude/settings.json, .codex/hooks.json).

  node scripts/agent-hook.mjs edit   after each edit or shell command
  node scripts/agent-hook.mjs stop   when the agent tries to finish

edit checks the files whose size or modification time changed since the last check, whichever tool changed them, and
tells the agent about FAIL and ADVISORY results once per change. stop checks anything still unchecked, then runs
agent:check --handoff once per state of the checkout and asks the agent to continue when something failed or could not
run. It never blocks twice in a row. Results and a lock live in the worktree's git directory, so worktrees run apart.

Claude Code reads .claude/settings.json in each worktree. Codex reads .codex/hooks.json from the main checkout for every
linked worktree, and skips it without a warning until someone trusts it with /hooks there, again after it changes.

  git config trooptotask.agentHooks false     turn the hooks off for every worktree of this clone
  git config --unset trooptotask.agentHooks   turn them back on`;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const execute = promisify(execFile);
const listed = 8;
// Ten and twenty seconds under the hook timeouts in .claude/settings.json and .codex/hooks.json, so a result always
// arrives before the client gives up on the hook.
const budget = { edit: 140_000, stop: 580_000 };
const event = process.argv[2];
const deadline = Date.now() + (budget[event] ?? 0);
const left = () => deadline - Date.now();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function git(...args) {
	const { stdout } = await execute('git', ['-c', 'core.quotePath=false', ...args], {
		cwd: root,
		maxBuffer: 1 << 26,
		timeout: Math.max(1_000, left())
	});
	return stdout;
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

function agentCheck(args) {
	const timeout = left() - 5_000;
	if (timeout < 5_000) return Promise.resolve({ status: 'blocked', message: 'no time was left in this hook' });
	return new Promise((resolve) => {
		// agent:check starts its own processes. Its own process group lets a timeout stop all of them.
		const child = spawn(process.execPath, ['scripts/agent-check.mjs', '--json', ...args], {
			cwd: root,
			detached: true,
			stdio: ['ignore', 'pipe', 'ignore']
		});
		let stdout = '';
		let timedOut = false;
		child.stdout.on('data', (chunk) => (stdout += chunk));
		const timer = setTimeout(() => {
			timedOut = true;
			try {
				process.kill(-child.pid, 'SIGKILL');
			} catch {
				// It already exited.
			}
		}, timeout);
		const finish = (error) => {
			clearTimeout(timer);
			try {
				resolve(JSON.parse(stdout));
			} catch {
				const message = timedOut ? `timed out after ${Math.round(timeout / 1000)}s` : (error?.message ?? 'no result');
				resolve({ status: 'blocked', message });
			}
		};
		child.on('error', finish);
		child.on('close', () => finish());
	});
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

// Checks the files changed since the last check and remembers which of them failed.
async function checkEdits(state) {
	const dirty = await dirtyFiles();
	const changed = [...dirty].filter(([file, signature]) => state.files[file] !== signature).map(([file]) => file);
	state.files = Object.fromEntries(dirty);
	state.failing = state.failing.filter((file) => dirty.has(file) && !changed.includes(file));
	if (!changed.length) return { found: [], changed, dirty };
	const result = await agentCheck(['--', ...changed]);
	for (const check of result.checks ?? [])
		for (const finding of check.findings)
			if (finding.severity === 'error' && changed.includes(finding.path) && !state.failing.includes(finding.path))
				state.failing.push(finding.path);
	return { found: lines(result, { advisories: true }), changed, dirty };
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
	const { dirty } = await checkEdits(state);
	const key = JSON.stringify([(await git('rev-parse', 'HEAD')).trim(), [...dirty].sort()]);
	if (key === state.stopKey) return [];
	state.stopKey = key;
	const report = [];
	const base = await handoffBase();
	if (!base)
		report.push(
			'UNAVAILABLE handoff: no origin/main or main to compare with. Run npm run --silent agent:check -- --handoff --base <branch>'
		);
	else if (dirty.size || (await git('rev-list', '--count', `${base}..HEAD`)).trim() !== '0') {
		const result = await agentCheck(['--handoff', '--base', base]);
		if (result.status === 'fail' || result.status === 'blocked') report.push(...lines(result, { advisories: false }));
	}
	for (const file of state.failing)
		if (!report.some((line) => line.includes(` ${file}`))) report.push(`FAIL ${file} still fails agent:check.`);
	return report;
}

async function main() {
	let active = false;
	if (event === 'stop')
		try {
			active = JSON.parse(readFileSync(0, 'utf8'))?.stop_hook_active === true;
		} catch {
			// Only stop_hook_active is read from the hook input, and it is optional.
		}
	if (active) return null;
	const statePath = path.resolve(root, (await git('rev-parse', '--git-path', 'agent-hook-state.json')).trim());
	// An edit hook gives up quickly, since stop checks whatever it skipped. Stop waits while it still has time to check.
	const wait = event === 'edit' ? 20_000 : budget.stop - 120_000;
	const output = await withLock(`${statePath}.lock`, wait, async () => {
		let saved = {};
		try {
			saved = JSON.parse(readFileSync(statePath, 'utf8')) ?? {};
		} catch {
			// First run in this worktree.
		}
		const state = {
			files: saved.files ?? {},
			failing: Array.isArray(saved.failing) ? saved.failing : [],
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
		if (!(await disabled())) {
			const output = await main();
			if (output) console.log(JSON.stringify(output));
		}
	} catch (error) {
		console.error(
			`agent hook could not run: ${String(error.message).split('\n')[0]} Run npm run --silent agent:check yourself.`
		);
		process.exitCode = 1;
	}
}
