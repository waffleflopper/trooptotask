import { execFile } from 'node:child_process';
import { closeSync, openSync, readFileSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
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

async function git(...args) {
	const { stdout } = await execute('git', ['-c', 'core.quotePath=false', ...args], { cwd: root, maxBuffer: 1 << 26 });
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

// A lock whose holder died, or that has no holder written after ten seconds, is stale.
function stale(file) {
	const holder = Number(readFileSync(file, 'utf8'));
	if (!holder) return Date.now() - statSync(file).mtimeMs > 10_000;
	try {
		process.kill(holder, 0);
		return false;
	} catch (error) {
		return error.code === 'ESRCH';
	}
}

async function withLock(file, body) {
	const deadline = Date.now() + 120_000;
	for (;;) {
		try {
			const descriptor = openSync(file, 'wx');
			writeSync(descriptor, String(process.pid));
			closeSync(descriptor);
			break;
		} catch (error) {
			if (error.code !== 'EEXIST') throw error;
			let gone = false;
			try {
				gone = stale(file);
			} catch (reading) {
				if (reading.code !== 'ENOENT') throw reading;
			}
			if (gone) rmSync(file, { force: true });
			else if (Date.now() > deadline)
				throw new Error('another agent:check hook held the lock for two minutes', { cause: error });
			else await new Promise((resolve) => setTimeout(resolve, 100));
		}
	}
	try {
		return await body();
	} finally {
		rmSync(file, { force: true });
	}
}

async function agentCheck(args, timeout) {
	try {
		const { stdout } = await execute(process.execPath, ['scripts/agent-check.mjs', '--json', ...args], {
			cwd: root,
			timeout,
			maxBuffer: 1 << 26
		});
		return JSON.parse(stdout);
	} catch (error) {
		try {
			return JSON.parse(error.stdout);
		} catch {
			return { status: 'blocked', message: error.killed ? `timed out after ${timeout / 1000}s` : error.message };
		}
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

// Checks the files changed since the last check and remembers which of them failed.
async function checkEdits(state) {
	const dirty = await dirtyFiles();
	const changed = [...dirty].filter(([file, signature]) => state.files[file] !== signature).map(([file]) => file);
	state.files = Object.fromEntries(dirty);
	state.failing = state.failing.filter((file) => dirty.has(file) && !changed.includes(file));
	if (!changed.length) return { found: [], changed, dirty };
	const result = await agentCheck(['--', ...changed], 120_000);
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
	if (base && (dirty.size || (await git('rev-list', '--count', `${base}..HEAD`)).trim() !== '0')) {
		const result = await agentCheck(['--handoff', '--base', base], 600_000);
		if (result.status === 'fail' || result.status === 'blocked') report.push(...lines(result, { advisories: false }));
	}
	for (const file of state.failing)
		if (!report.some((line) => line.includes(` ${file}`))) report.push(`FAIL ${file} still fails agent:check.`);
	return report;
}

const event = process.argv[2];
if (event !== 'edit' && event !== 'stop') {
	console.log(help);
	process.exitCode = event === '--help' || event === '-h' ? 0 : 2;
} else if (!(await disabled())) {
	let input = {};
	if (event === 'stop')
		try {
			input = JSON.parse(readFileSync(0, 'utf8'));
		} catch {
			// Only stop_hook_active is read from the hook input, and it is optional.
		}
	const statePath = path.resolve(root, (await git('rev-parse', '--git-path', 'agent-hook-state.json')).trim());
	const output = await withLock(`${statePath}.lock`, async () => {
		let saved = {};
		try {
			saved = JSON.parse(readFileSync(statePath, 'utf8'));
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
		} else if (input.stop_hook_active !== true) {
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
	if (output) console.log(JSON.stringify(output));
}
