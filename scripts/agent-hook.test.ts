import { execFileSync, spawnSync } from 'node:child_process';
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	utimesSync,
	writeFileSync
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// Stands in for agent-check.mjs: a file containing "bad" fails, and every call is logged.
const stub = `import { appendFileSync, readFileSync } from 'node:fs';
const args = process.argv.slice(2).filter((arg) => arg !== '--json');
appendFileSync('calls.log', args.join(' ') + '\\n');
const handoff = args[0] === '--handoff';
const files = handoff ? ['app.ts'] : args.slice(args.indexOf('--') + 1);
const findings = files
	.filter((file) => { try { return readFileSync(file, 'utf8').includes('bad'); } catch { return false; } })
	.map((file) => ({ severity: 'error', path: file, line: 1, rule: 'no-bad', message: 'Bad code.' }));
console.log(JSON.stringify({ status: findings.length ? 'fail' : 'pass', checks: [{ id: 'eslint', status: findings.length ? 'fail' : 'pass', findings }] }));
process.exitCode = findings.length ? 1 : 0;
`;

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

function repository() {
	const root = mkdtempSync(path.join(os.tmpdir(), 't2t-agent-hook-'));
	roots.push(root);
	const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
	git('init', '--quiet', '--initial-branch=main');
	git('config', 'user.email', 'hook-test@example.test');
	git('config', 'user.name', 'Hook fixture');
	mkdirSync(path.join(root, 'scripts'));
	copyFileSync(path.join(import.meta.dirname, 'agent-hook.mjs'), path.join(root, 'scripts/agent-hook.mjs'));
	writeFileSync(path.join(root, 'scripts/agent-check.mjs'), stub);
	writeFileSync(path.join(root, '.gitignore'), 'calls.log\n');
	writeFileSync(path.join(root, 'app.ts'), 'export const value = 1;\n');
	git('add', '.');
	git('commit', '--quiet', '-m', 'fixture');
	git('checkout', '--quiet', '-b', 'work');
	const write = (contents: string) => writeFileSync(path.join(root, 'app.ts'), contents);
	const hook = (event: 'edit' | 'stop', input: unknown = {}, env: NodeJS.ProcessEnv = {}) => {
		const result = spawnSync(process.execPath, ['scripts/agent-hook.mjs', event], {
			cwd: root,
			input: JSON.stringify(input),
			env: { ...process.env, ...env },
			encoding: 'utf8'
		});
		if (result.status !== 0) throw new Error(result.stderr);
		return result.stdout.trim() ? JSON.parse(result.stdout) : null;
	};
	const calls = () => {
		try {
			return readFileSync(path.join(root, 'calls.log'), 'utf8').trim().split('\n').filter(Boolean);
		} catch {
			return [];
		}
	};
	return { root, git, write, hook, calls };
}

describe('agent hook', () => {
	it('reports a failing edit once, and checks again only after the file changes', () => {
		const repo = repository();
		expect(repo.hook('edit')).toBeNull();
		expect(repo.calls()).toEqual([]);

		repo.write('export const value = "bad";\n');
		const feedback = repo.hook('edit');
		expect(feedback.hookSpecificOutput.hookEventName).toBe('PostToolUse');
		expect(feedback.hookSpecificOutput.additionalContext).toContain('FAIL eslint app.ts:1 no-bad: Bad code.');
		expect(repo.hook('edit')).toBeNull();
		expect(repo.calls()).toEqual(['-- app.ts']);

		repo.write('export const value = 2;\n');
		expect(repo.hook('edit')).toBeNull();
		expect(repo.calls()).toEqual(['-- app.ts', '-- app.ts']);
	});

	it('blocks finishing once per state, and never while already continuing', () => {
		const repo = repository();
		repo.write('export const value = "bad";\n');
		expect(repo.hook('stop', { stop_hook_active: true })).toBeNull();

		const blocked = repo.hook('stop', { stop_hook_active: false });
		expect(blocked.decision).toBe('block');
		expect(blocked.reason).toContain('FAIL eslint app.ts:1 no-bad: Bad code.');
		expect(repo.hook('stop')).toBeNull();
		expect(repo.calls()).toEqual(['-- app.ts', '--handoff --base main']);

		repo.write('export const value = 3;\n');
		expect(repo.hook('stop')).toBeNull();
	});

	it('does nothing when the clone opts out', () => {
		const repo = repository();
		repo.write('export const value = "bad";\n');
		const off = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'trooptotask.agentHooks', GIT_CONFIG_VALUE_0: 'false' };
		expect(repo.hook('edit', {}, off)).toBeNull();
		expect(repo.hook('stop', {}, off)).toBeNull();
		expect(repo.calls()).toEqual([]);
	});

	it('takes over a lock nobody has touched for 30 seconds, whatever process it names', () => {
		const repo = repository();
		const lock = path.join(repo.root, '.git/agent-hook-state.json.lock');
		writeFileSync(lock, String(process.pid));
		const untouched = new Date(Date.now() - 60_000);
		utimesSync(lock, untouched, untouched);
		repo.write('export const value = "bad";\n');
		expect(repo.hook('edit').hookSpecificOutput.additionalContext).toContain('FAIL eslint app.ts:1');
		expect(existsSync(lock)).toBe(false);
	});

	it('reads a null hook input as no input', () => {
		const repo = repository();
		repo.write('export const value = "bad";\n');
		expect(repo.hook('stop', null).decision).toBe('block');
	});

	it('says so when there is no main branch to hand off against', () => {
		const repo = repository();
		repo.git('branch', '-m', 'main', 'trunk');
		repo.write('export const value = 4;\n');
		expect(repo.hook('stop').reason).toContain('UNAVAILABLE handoff: no origin/main or main');
	});

	it('reports a missing git in one line', () => {
		const repo = repository();
		const result = spawnSync(process.execPath, ['scripts/agent-hook.mjs', 'edit'], {
			cwd: repo.root,
			env: { PATH: '/nonexistent' },
			encoding: 'utf8'
		});
		expect(result.status).toBe(1);
		expect(result.stderr.trim().split('\n')).toEqual([
			expect.stringContaining('agent hook could not run: spawn git ENOENT')
		]);
	});
});
