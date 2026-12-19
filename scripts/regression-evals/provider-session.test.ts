import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
	claudeEnvironmentArgs,
	claudeHookEvents,
	codexHookFeedback,
	judge,
	judgeAttempt,
	observeClaude,
	openClaudeHome,
	openCodexHome,
	probeCodex,
	projectConfig,
	providerEnv,
	scoreBlock,
	workerSessions,
	requirements
} from './provider-session.mjs';

const scratch: string[] = [];
function temporary(): string {
	const dir = mkdtempSync(path.join(os.tmpdir(), 'provider-session-'));
	scratch.push(dir);
	return dir;
}
afterEach(() => {
	for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function write(dir: string, file: string, contents: string): void {
	mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
	writeFileSync(path.join(dir, file), contents);
}

const hooksFile = JSON.stringify({
	hooks: {
		PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'true' }] }],
		Stop: [{ hooks: [{ type: 'command', command: 'true' }] }],
		SessionEnd: []
	}
});

describe('project config a provider is expected to load', () => {
	it('lists declared hooks per provider and gives Claude every server the project registers', async () => {
		const candidate = temporary();
		write(candidate, '.claude/settings.json', hooksFile);
		write(candidate, '.codex/hooks.json', hooksFile);
		write(
			candidate,
			'.mcp.json',
			JSON.stringify({ mcpServers: { svelte: { command: 'npx', args: ['-y', '@sveltejs/mcp'] } } })
		);
		write(
			candidate,
			'.codex/config.toml',
			'[mcp_servers.trooptotask-verification]\ncommand = "npm"\nargs = ["run", "--silent", "verify:app", "--", "mcp"]\n\n[mcp_servers.off]\ncommand = "x"\nenabled = false\n'
		);

		const config = await projectConfig(candidate);

		expect(config.hooks).toEqual({ claude: ['PostToolUse', 'Stop'], codex: ['PostToolUse', 'Stop'] });
		expect(requirements('codex', config)).toEqual({
			hooks: ['PostToolUse', 'Stop'],
			mcp: ['trooptotask-verification']
		});
		expect(requirements('claude', config).mcp).toEqual(['trooptotask-verification', 'svelte']);
		expect(config.mcp.claude['trooptotask-verification']).toEqual({
			command: 'npm',
			args: ['run', '--silent', 'verify:app', '--', 'mcp']
		});
	});

	it('requires nothing of a candidate that declares nothing', async () => {
		const config = await projectConfig(temporary());
		expect(requirements('codex', config)).toEqual({ hooks: [], mcp: [] });
		expect(requirements('claude', config)).toEqual({ hooks: [], mcp: [] });
	});
});

describe('judging what a provider loaded', () => {
	const required = { hooks: ['PostToolUse', 'Stop'], mcp: ['trooptotask-verification'] };
	const tools = ['launch', 'status', 'cleanup'];
	const loadedServer = { name: 'trooptotask-verification', status: 'connected', error: null, tools };
	const hook = (event: string, trust = 'trusted') => ({ event, source: '.codex/hooks.json', trust, enabled: true });

	it('passes a Codex run whose hooks are trusted and fired and whose server loaded', () => {
		const observed = {
			apiKeySource: null,
			hooks: [hook('postToolUse'), hook('stop')],
			mcp: [loadedServer],
			fired: [{ event: 'postToolUse', status: 'completed', failed: false }]
		};
		expect(judge(required, observed)).toEqual([]);
	});

	it('blocks an untrusted project: no hooks listed, no server, nothing fired', () => {
		const observed = { apiKeySource: null, hooks: [], mcp: [], fired: [] };
		expect(judge(required, observed)).toEqual([
			'MCP server trooptotask-verification is declared by the project and the provider did not load it.',
			'The PostToolUse hook is declared by the project and the provider did not load it.',
			'The Stop hook is declared by the project and the provider did not load it.',
			'The project declares hooks (PostToolUse, Stop) and none fired.'
		]);
	});

	it('blocks a listed hook that Codex has not been told to trust', () => {
		const observed = {
			apiKeySource: null,
			hooks: [hook('postToolUse', 'untrusted'), hook('stop')],
			mcp: [loadedServer],
			fired: [{ event: 'stop', status: 'completed', failed: false }]
		};
		expect(judge(required, observed)).toEqual([
			'The PostToolUse hook is untrusted.',
			'The PostToolUse hook did not fire during the probe.'
		]);
		expect(judge(required, { ...observed, hooks: [hook('postToolUse'), hook('stop')] })).toEqual([
			'The PostToolUse hook did not fire during the probe.'
		]);
	});

	it('blocks a hook that fired and failed', () => {
		const observed = {
			apiKeySource: null,
			hooks: [hook('postToolUse'), hook('stop')],
			mcp: [loadedServer],
			fired: [{ event: 'postToolUse', status: 'failed', failed: true }]
		};
		expect(judge(required, observed)).toEqual(['The postToolUse hook ran and reported failed.']);
	});

	it('blocks a server that failed, one that is connected with no tools, and one that never started', () => {
		const base = { apiKeySource: null, hooks: [], fired: [] };
		const answered = 'MCP startup failed: Mcp error: -32603: No owned session. Run launch first.';
		const verification = { name: 'trooptotask-verification', error: null };
		const run = (entry: object) => judge({ hooks: [], mcp: ['trooptotask-verification'] }, { ...base, mcp: [entry] });
		expect(run({ ...verification, status: 'failed', error: answered, tools: [] })).toEqual([
			`MCP server trooptotask-verification is failed: ${answered}.`
		]);
		expect(run({ ...verification, status: 'connected', tools: [] })).toEqual([
			'MCP server trooptotask-verification is connected and lists no tools. Launch its worker in the candidate first.'
		]);
		expect(run({ ...verification, status: 'absent', tools: [] })).toEqual([
			'MCP server trooptotask-verification is absent.'
		]);
	});

	it('blocks a Claude session that has hooks declared and none fired, or that would bill an API key', () => {
		const events = [
			{
				type: 'system',
				subtype: 'init',
				apiKeySource: 'ANTHROPIC_API_KEY',
				tools: ['mcp__svelte__get-documentation', 'mcp__other__x'],
				mcp_servers: [{ name: 'svelte', status: 'failed' }]
			}
		];
		const observed = observeClaude(events);
		expect(observed.mcp).toEqual([{ name: 'svelte', status: 'failed', error: null, tools: ['get-documentation'] }]);
		expect(judge({ hooks: ['Stop'], mcp: ['svelte'] }, observed)).toEqual([
			'MCP server svelte is failed.',
			'The project declares hooks (Stop) and none fired.',
			'The provider would bill an API key (ANTHROPIC_API_KEY). Use the subscription login.'
		]);
	});
});

describe('judging an attempt that ran', () => {
	const required = { hooks: ['PostToolUse', 'Stop'], mcp: [] };
	const events = { PostToolUse: { responses: 3, failed: 0 }, Stop: { responses: 1, failed: 0 } };
	const claude = { provider: 'claude', required, timedOut: false, code: 0, guidanceLoaded: true };

	it('accepts a Claude attempt whose hooks ran, and a timed out one that never reached Stop', () => {
		expect(judgeAttempt({ ...claude, evidence: { events } })).toEqual([]);
		expect(
			judgeAttempt({
				...claude,
				timedOut: true,
				code: null,
				evidence: { events: { PostToolUse: events.PostToolUse } }
			})
		).toEqual([]);
	});

	it('invalidates missing or failed hook evidence, a crash, and guidance that did not hold', () => {
		expect(judgeAttempt({ ...claude, evidence: { events: {} } })).toEqual([
			'The PostToolUse hook never ran during the attempt.',
			'The Stop hook never ran during the attempt.'
		]);
		expect(judgeAttempt({ ...claude, evidence: { events: { ...events, Stop: { responses: 2, failed: 1 } } } })).toEqual(
			['The Stop hook failed 1 of 2 runs.']
		);
		expect(judgeAttempt({ ...claude, code: 1, guidanceLoaded: false, evidence: { events } })).toEqual([
			'The provider exited 1.',
			'The guidance probe did not quote the expected line without tools, so the guidance did not hold.'
		]);
	});

	it('requires separate evidence for Codex edits and completion', () => {
		const codex = { ...claude, provider: 'codex' };
		const check = (evidence: object) => judgeAttempt({ ...codex, evidence });
		expect(check({ stopKeyChanged: true })).toEqual(['No PostToolUse evidence during the attempt.']);
		expect(check({ editContext: 2 })).toEqual(['No completed Stop hook during the attempt.']);
		expect(check({ editContext: 2, stopKeyChanged: true })).toEqual([]);
		expect(check({ editState: true, stopKeyChanged: true })).toEqual([]);
		expect(judgeAttempt({ ...codex, required: { hooks: [], mcp: [] }, evidence: {} })).toEqual([]);
	});
});

describe('evidence that hooks ran during an attempt', () => {
	it('counts Claude hook responses by event and the failing ones', () => {
		const response = (hook_event: string, outcome: string) => ({
			type: 'system',
			subtype: 'hook_response',
			hook_event,
			outcome,
			exit_code: outcome === 'success' ? 0 : 1
		});
		const events = [
			response('PostToolUse', 'success'),
			response('PostToolUse', 'error'),
			response('Stop', 'success'),
			{ type: 'system', subtype: 'hook_started' }
		];
		expect(claudeHookEvents(events)).toEqual({
			PostToolUse: { responses: 2, failed: 1 },
			Stop: { responses: 1, failed: 0 }
		});
	});

	it('counts the feedback Codex put in front of the model, which is all its session file keeps of a hook', () => {
		const context = {
			type: 'response_item',
			payload: { internal_chat_message_metadata_passthrough: { content_item_kinds: ['hooks.additional_context'] } }
		};
		const prompt = { type: 'event_msg', payload: { item: { type: 'HookPrompt' } } };
		const other = {
			type: 'response_item',
			payload: { internal_chat_message_metadata_passthrough: { content_item_kinds: ['text'] } }
		};
		expect(codexHookFeedback([context, other, prompt, context])).toEqual({ editContext: 2, stopPrompts: 1 });
	});
});

describe('the scratch Codex home', () => {
	function login(dir: string, mode: string): string {
		const contents = JSON.stringify({
			auth_mode: mode,
			tokens: { access_token: 'synthetic', refresh_token: 'never-copy-this' }
		});
		write(dir, 'auth.json', contents);
		write(dir, 'config.toml', 'model = "personal"\n[hooks.state."personal"]\ntrusted_hash = "sha256:x"\n');
		return contents;
	}
	const digest = (dir: string) =>
		createHash('sha256')
			.update(readFileSync(path.join(dir, 'auth.json')))
			.update(readFileSync(path.join(dir, 'config.toml')))
			.digest('hex');

	it('copies only the login, trusts the candidate, leaves the real home byte for byte, and removes the login after', async () => {
		const real = temporary();
		const run = temporary();
		const candidate = path.join(run, 'candidate');
		mkdirSync(candidate);
		login(real, 'chatgpt');
		const before = digest(real);
		const original = process.env.CODEX_HOME;
		process.env.CODEX_HOME = real;
		try {
			const home = await openCodexHome(run, candidate);
			const config = readFileSync(path.join(home.dir, 'config.toml'), 'utf8');
			expect(config).toContain('trust_level = "trusted"');
			expect(config).not.toContain('personal');
			expect(home.env.CODEX_HOME).toBe(home.dir);
			expect(home.env.HOME).toBe(home.dir);
			expect(readFileSync(path.join(home.dir, 'auth.json'), 'utf8')).not.toContain('never-copy-this');
			expect(readdirSync(home.dir).sort()).toEqual(['auth.json', 'config.toml']);

			writeFileSync(path.join(home.dir, 'auth.json'), '{"auth_mode":"chatgpt","tokens":{"access_token":"rotated"}}');
			expect(await home.close()).toEqual({ authRefreshedInCopy: true });
			expect(readdirSync(home.dir)).toEqual(['config.toml']);
			expect(digest(real)).toBe(before);
		} finally {
			if (original === undefined) delete process.env.CODEX_HOME;
			else process.env.CODEX_HOME = original;
		}
	});

	it('exposes only the candidate worker in the scratch home', async () => {
		const real = temporary();
		const candidate = temporary();
		const run = temporary();
		const source = path.join(real, '.codex');
		mkdirSync(source);
		login(source, 'chatgpt');
		vi.stubEnv('HOME', real);
		vi.stubEnv('CODEX_HOME', source);
		try {
			const session = await workerSessions(candidate);
			mkdirSync(session, { recursive: true });
			write(session, 'worker-1', 'owned');
			write(path.dirname(session), 'other', 'foreign');
			const home = await openCodexHome(run, candidate);
			try {
				const visible = await workerSessions(candidate, home.env.HOME);
				expect(readFileSync(path.join(visible, 'worker-1'), 'utf8')).toBe('owned');
				expect(readdirSync(path.dirname(visible))).toEqual([path.basename(session)]);
			} finally {
				await home.close();
			}
		} finally {
			vi.unstubAllEnvs();
		}
	});

	it('rejects missing Codex without leaving a copied login', async () => {
		const real = temporary();
		const run = temporary();
		const candidate = path.join(run, 'candidate');
		mkdirSync(candidate);
		login(real, 'chatgpt');
		const original = process.env.CODEX_HOME;
		process.env.CODEX_HOME = real;
		try {
			const home = await openCodexHome(run, candidate);
			try {
				await expect(
					probeCodex({
						home: { ...home, env: { ...home.env, PATH: run } },
						candidate,
						settings: {},
						required: { hooks: [], mcp: [] }
					})
				).rejects.toThrow('ENOENT');
			} finally {
				await home.close();
			}
			expect(readdirSync(home.dir)).not.toContain('auth.json');
		} finally {
			if (original === undefined) delete process.env.CODEX_HOME;
			else process.env.CODEX_HOME = original;
		}
	});

	it('withholds trust on request and refuses a login that is not a subscription', async () => {
		const real = temporary();
		const run = temporary();
		const candidate = path.join(run, 'candidate');
		mkdirSync(candidate);
		login(real, 'chatgpt');
		const original = process.env.CODEX_HOME;
		process.env.CODEX_HOME = real;
		try {
			const home = await openCodexHome(run, candidate, { withholdTrust: true });
			expect(readFileSync(path.join(home.dir, 'config.toml'), 'utf8')).not.toContain('trusted');
			login(real, 'apikey');
			await expect(openCodexHome(run, candidate)).rejects.toThrow('never uses a paid API key');
		} finally {
			if (original === undefined) delete process.env.CODEX_HOME;
			else process.env.CODEX_HOME = original;
		}
	});
});

describe('provider isolation', () => {
	it('never asks a provider to skip permissions, and allows only the servers the arm needs', () => {
		const args = claudeEnvironmentArgs('/run/claude-mcp.json', ['trooptotask-verification', 'svelte']);
		expect(args.join(' ')).not.toMatch(/dangerously|bypass/i);
		expect(args).toContain('--strict-mcp-config');
		expect(args[args.indexOf('--permission-mode') + 1]).toBe('acceptEdits');
		expect(args[args.indexOf('--allowedTools') + 1]).toBe('mcp__trooptotask-verification,mcp__svelte');
		expect(JSON.parse(args[args.indexOf('--settings') + 1]).sandbox).toMatchObject({
			enabled: true,
			allowUnsandboxedCommands: false
		});
		expect(claudeEnvironmentArgs('/run/claude-mcp.json', [])).not.toContain('--allowedTools');
	});

	it('removes the variables that would bill an API key or a cloud account', () => {
		const names = [
			'ANTHROPIC_API_KEY',
			'ANTHROPIC_BASE_URL',
			'OPENAI_API_KEY',
			'CODEX_API_KEY',
			'CLAUDE_CODE_USE_BEDROCK'
		];
		const kept = process.env.HOME;
		for (const name of names) process.env[name] = 'synthetic';
		try {
			const env = providerEnv();
			for (const name of names) expect(env).not.toHaveProperty(name);
			expect(env.HOME).toBe(kept);
		} finally {
			for (const name of names) delete process.env[name];
		}
	});

	function claudeLogin(expiresAt: number, extra = {}): string {
		return JSON.stringify({
			claudeAiOauth: { accessToken: 'synthetic', refreshToken: 'synthetic', expiresAt, ...extra }
		});
	}

	it('copies only the subscription login, removes it and the account file after, and clears an earlier copy', async () => {
		const real = temporary();
		const run = temporary();
		const login = claudeLogin(Date.now() + 8 * 3600_000);
		write(real, '.credentials.json', login);
		write(real, 'CLAUDE.md', 'personal');
		write(real, 'settings.json', '{"apiKeyHelper":"x"}');
		write(run, 'claude-home/.credentials.json', 'stale');
		write(run, 'claude-home/leftover', 'stale');
		const original = process.env.CLAUDE_CONFIG_DIR;
		process.env.CLAUDE_CONFIG_DIR = real;
		try {
			const home = await openClaudeHome(run, { minutes: 45 });
			expect(readdirSync(home.dir)).toEqual(['.credentials.json']);
			expect(readFileSync(path.join(home.dir, '.credentials.json'), 'utf8')).toBe(login);
			expect(home.env.CLAUDE_CONFIG_DIR).toBe(home.dir);
			writeFileSync(path.join(home.dir, '.claude.json'), '{"oauthAccount":{}}');
			expect(await home.close()).toEqual({ authRefreshedInCopy: false });
			expect(readdirSync(home.dir)).toEqual([]);
			expect(readFileSync(path.join(real, '.credentials.json'), 'utf8')).toBe(login);
		} finally {
			if (original === undefined) delete process.env.CLAUDE_CONFIG_DIR;
			else process.env.CLAUDE_CONFIG_DIR = original;
		}
	});

	it('refuses a Claude login that is not a subscription or would expire during the run', async () => {
		const real = temporary();
		const run = temporary();
		const original = process.env.CLAUDE_CONFIG_DIR;
		process.env.CLAUDE_CONFIG_DIR = real;
		try {
			write(real, '.credentials.json', JSON.stringify({ apiKey: 'synthetic' }));
			await expect(openClaudeHome(run, { minutes: 45 })).rejects.toThrow('never uses a paid API key');
			write(real, '.credentials.json', claudeLogin(Date.now() + 30 * 60_000));
			await expect(openClaudeHome(run, { minutes: 45 })).rejects.toThrow('expires in');
		} finally {
			if (original === undefined) delete process.env.CLAUDE_CONFIG_DIR;
			else process.env.CLAUDE_CONFIG_DIR = original;
		}
	});
});

describe('experiment scoring', () => {
	const probe = { id: 'a', provider: 'codex', invalid: [] };
	const attempt = { provider: 'codex', environment: { probe: 'a' } };
	const valid = { guidance: { experiment: 'feedback' }, probes: [probe], attempts: [attempt] };
	it('accepts the matching attempt and permits manual non-experiment scores', () => {
		expect(scoreBlock(valid, 'codex')).toBeNull();
		expect(scoreBlock({}, 'none')).toBeNull();
	});
	it.each([
		{ attempts: [] },
		{ attempts: [{ ...attempt, cancelled: 'SIGTERM' }] },
		{ attempts: [{ ...attempt, invalid: ['checkout changed'] }] },
		{ probes: [] },
		{ probes: [{ ...probe, id: 'b' }] },
		{ probes: [{ ...probe, provider: 'claude' }] },
		{ probes: [{ ...probe, invalid: ['missing hook'] }] }
	])('rejects incomplete evidence %j', (change) => {
		expect(scoreBlock({ ...valid, ...change }, 'codex')).toBeTruthy();
	});
});
