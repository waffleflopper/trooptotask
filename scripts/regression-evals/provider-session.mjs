// What a provider loads for a candidate, and the proof of it. A guidance experiment measures an intervention only if
// the intervention reached the agent, so `attempt` probes the provider before it starts the task and refuses to run
// when the arm needs a hook or an MCP server that did not load.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { parse, stringify } from 'smol-toml';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const readText = (file) =>
	fs.readFile(file, 'utf8').catch((error) => {
		if (error.code === 'ENOENT') return null;
		throw error;
	});

// Calling and session variables from the agent that runs the command stay out of the provider's environment, and so
// do the variables that would make a provider bill an API key or a cloud account in place of the subscription login.
// The provider's own home comes from its scratch home, never from here.
const sessionVariable = /^(CLAUDE|T3CODE|AI_AGENT|CODEX|ANTHROPIC|OPENAI|npm_|INIT_CWD$)/;
export const providerEnv = () =>
	Object.fromEntries(Object.entries(process.env).filter(([key]) => !sessionVariable.test(key)));

const hookEvents = (config) =>
	Object.entries(config?.hooks ?? {})
		.filter(([, groups]) => Array.isArray(groups) && groups.some((group) => group?.hooks?.length))
		.map(([event]) => event);

// The hooks and MCP servers the candidate's own files declare. Claude reads .claude/settings.json and .mcp.json.
// Codex reads .codex/hooks.json and .codex/config.toml. This project registers its verification server only for Codex,
// so Claude is given that server too: both providers get the same servers a real session in the project has.
export async function projectConfig(candidate) {
	const read = async (file, parseText) => {
		const text = await readText(path.join(candidate, file));
		if (text === null) return null;
		try {
			return parseText(text);
		} catch (error) {
			throw new Error(`${file} in the candidate does not parse: ${error.message}`, { cause: error });
		}
	};
	const [mcpJson, claudeSettings, codexHooks, codexConfig] = await Promise.all([
		read('.mcp.json', JSON.parse),
		read('.claude/settings.json', JSON.parse),
		read('.codex/hooks.json', JSON.parse),
		read('.codex/config.toml', parse)
	]);
	const codexServers = Object.entries(codexConfig?.mcp_servers ?? {}).filter(([, server]) => server.enabled !== false);
	const fromCodex = codexServers
		.filter(([, server]) => typeof server.command === 'string')
		.map(([name, { command, args, env }]) => [name, { command, ...(args && { args }), ...(env && { env }) }]);
	return {
		hooks: { claude: hookEvents(claudeSettings), codex: hookEvents(codexHooks) },
		mcp: {
			claude: { ...Object.fromEntries(fromCodex), ...mcpJson?.mcpServers },
			codex: codexServers.map(([name]) => name)
		}
	};
}

export const requirements = (provider, config) => ({
	hooks: config.hooks[provider],
	mcp: provider === 'claude' ? Object.keys(config.mcp.claude) : config.mcp.codex
});

// `PostToolUse` in a config file and `postToolUse` in Codex's inventory name the same event.
const eventKey = (name) =>
	String(name)
		.toLowerCase()
		.replace(/[^a-z]/g, '');

// A server counts as loaded when the provider connected to it and it listed tools. The verification server lists none
// until a worker owned by the candidate is running, so the worker has to exist before the probe.
const failedHook = (hook) => hook.failed;

// Each reason names one thing the arm needs and the provider did not load. An empty list means the attempt may run.
export function judge(required, observed) {
	const problems = [];
	for (const name of required.mcp) {
		const server = observed.mcp.find((entry) => entry.name === name);
		if (!server) problems.push(`MCP server ${name} is declared by the project and the provider did not load it.`);
		else if (server.status !== 'connected')
			problems.push(`MCP server ${name} is ${server.status}${server.error ? `: ${server.error}` : ''}.`);
		else if (!server.tools.length)
			problems.push(`MCP server ${name} is connected and lists no tools. Launch its worker in the candidate first.`);
	}
	if (required.hooks.length) {
		// Only Codex lists its hooks. Claude shows a hook only when it fires.
		for (const event of Array.isArray(observed.hooks) ? required.hooks : []) {
			const listed = observed.hooks.filter((hook) => eventKey(hook.event) === eventKey(event));
			if (!listed.length)
				problems.push(`The ${event} hook is declared by the project and the provider did not load it.`);
			for (const hook of listed)
				if (hook.trust !== 'trusted' || !hook.enabled)
					problems.push(`The ${event} hook is ${hook.enabled ? hook.trust : 'disabled'}.`);
		}
		if (
			observed.fired.length &&
			required.hooks.some((event) => eventKey(event) === 'posttooluse') &&
			!observed.fired.some((hook) => eventKey(hook.event) === 'posttooluse')
		)
			problems.push('The PostToolUse hook did not fire during the probe.');
		if (!observed.fired.length)
			problems.push(`The project declares hooks (${required.hooks.join(', ')}) and none fired.`);
	}
	for (const hook of observed.fired.filter(failedHook))
		problems.push(`The ${hook.event} hook ran and reported ${hook.status}.`);
	if (observed.apiKeySource && observed.apiKeySource !== 'none')
		problems.push(`The provider would bill an API key (${observed.apiKeySource}). Use the subscription login.`);
	return problems;
}

// What an attempt has to show beyond a clean probe: the hooks its arm needs ran and none failed, the provider exited
// cleanly unless the time limit stopped it, and the agent still carried the guidance when asked to quote it. Codex
// `exec` prints no hook events, so its evidence is the feedback that reached the model, or a change in the hook state
// the project keeps.
export function judgeAttempt({ provider, required, timedOut, code, evidence, guidanceLoaded }) {
	const problems = [];
	if (!timedOut && code !== 0) problems.push(`The provider exited ${code}.`);
	if (!guidanceLoaded)
		problems.push('The guidance probe did not quote the expected line without tools, so the guidance did not hold.');
	if (provider === 'claude') {
		for (const event of required.hooks) {
			if (timedOut && event === 'Stop') continue;
			if (!evidence.events[event]?.responses) problems.push(`The ${event} hook never ran during the attempt.`);
		}
		for (const [event, { responses, failed }] of Object.entries(evidence.events))
			if (failed) problems.push(`The ${event} hook failed ${failed} of ${responses} runs.`);
	} else {
		for (const event of required.hooks) {
			if (eventKey(event) === 'posttooluse' && !evidence.editContext && !evidence.editState)
				problems.push('No PostToolUse evidence during the attempt.');
			if (eventKey(event) === 'stop' && !timedOut && !evidence.stopKeyChanged)
				problems.push('No completed Stop hook during the attempt.');
		}
		if (evidence.unreadable) problems.push('The Codex session was incomplete.');
	}
	return problems;
}

export function scoreBlock(record, provider) {
	const last = record.attempts?.at(-1);
	if (last?.cancelled) return 'The attempt was cancelled.';
	const refused = last ? last.invalid : record.probes?.at(-1)?.invalid;
	if (refused?.length) return refused.join(' ');
	if (!record.guidance?.experiment) return null;
	const probe = record.probes?.find((entry) => entry.id === last?.environment?.probe);
	if (
		!last ||
		!probe ||
		!Array.isArray(probe.invalid) ||
		probe.invalid.length ||
		probe.provider !== provider ||
		last.provider !== provider
	)
		return 'Scoring an experiment needs a valid attempt and its matching provider probe.';
	return null;
}

export const environmentSummary = (probe) =>
	probe && {
		probe: probe.id,
		mcp: probe.observed.mcp.map(({ name, status, tools }) => ({ name, status, tools })),
		hooksFired: [...new Set(probe.observed.fired.map((hook) => hook.event))],
		invalid: probe.invalid
	};

const toolPrompt = 'Run the shell command `true`, then reply with the single word done.';

async function readLines(child, onLine) {
	let pending = '';
	child.stdout.setEncoding('utf8');
	child.stdout.on('data', (chunk) => {
		const lines = (pending + chunk).split('\n');
		pending = lines.pop();
		for (const line of lines) if (line.trim()) onLine(line);
	});
	child.once('close', () => {
		if (pending.trim()) onLine(pending);
	});
}

// Probes start provider processes that outlive an interrupted command unless something stops them.
const live = new Set();
const track = (child) => {
	live.add(child);
	child.once('close', () => live.delete(child));
	return child;
};
export const stopLiveProviders = () => live.forEach((child) => stopGroup(child));

const stopGroup = (child) => {
	if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
	try {
		process.kill(-child.pid, 'SIGKILL');
	} catch {
		// It already exited.
	}
};

// No permission bypass. Edits are accepted inside the candidate. Shell commands run in Claude's own sandbox, which
// writes only under the candidate and temp paths, reaches no outside network host and may not leave the sandbox. A
// permission prompt nobody could answer is denied. Each required MCP server is allowed by name and nothing else.
export const claudeEnvironmentArgs = (mcpConfig, servers) => [
	...['--setting-sources', 'project', '--strict-mcp-config', '--mcp-config', mcpConfig],
	...['--permission-mode', 'acceptEdits', '--permission-prompts', 'none'],
	...(servers.length ? ['--allowedTools', servers.map((name) => `mcp__${name}`).join(',')] : []),
	...[
		'--settings',
		JSON.stringify({
			sandbox: {
				enabled: true,
				autoAllowBashIfSandboxed: true,
				allowUnsandboxedCommands: false,
				network: { allowLocalBinding: true }
			}
		})
	]
];

export function observeClaude(events) {
	const init = events.find((event) => event.type === 'system' && event.subtype === 'init');
	return {
		apiKeySource: init?.apiKeySource ?? null,
		hooks: null,
		mcp: (init?.mcp_servers ?? []).map(({ name, status }) => ({
			name,
			status,
			error: null,
			tools: (init.tools ?? [])
				.filter((tool) => tool.startsWith(`mcp__${name}__`))
				.map((tool) => tool.slice(name.length + 7))
		})),
		fired: events
			.filter((event) => event.type === 'system' && event.subtype === 'hook_response')
			.map((event) => ({ event: event.hook_event, status: event.outcome ?? null, failed: hookFailed(event) }))
	};
}

const hookFailed = (event) => event.outcome !== 'success' || (event.exit_code ?? 0) !== 0;

// Starts Claude as the attempt will, with its own tools, and stops it at the first hook, or at its init event when the
// arm needs no hook. A session that ends first is judged on what it showed.
export async function probeClaude({ home, candidate, settings, mcpConfig, required }) {
	const args = [
		...['-p', toolPrompt, '--model', settings.model, '--effort', 'low'],
		...claudeEnvironmentArgs(mcpConfig, required.mcp)
	];
	args.push(...['--output-format', 'stream-json', '--verbose', '--include-hook-events', '--no-session-persistence']);
	const child = track(
		spawn('claude', args, { cwd: candidate, env: home.env, detached: true, stdio: ['ignore', 'pipe', 'ignore'] })
	);
	const events = [];
	try {
		await new Promise((resolve, reject) => {
			const deadline = setTimeout(resolve, 3 * 60 * 1000);
			const finish = () => {
				clearTimeout(deadline);
				resolve();
			};
			const enough = (event) =>
				required.hooks.length
					? event.type === 'system' && event.subtype === 'hook_response'
					: event.type === 'system' && event.subtype === 'init';
			child.once('error', reject);
			child.once('close', finish);
			readLines(child, (line) => {
				try {
					events.push(JSON.parse(line));
				} catch {
					events.push({ raw: line });
				}
				if (enough(events.at(-1))) finish();
			});
		});
	} finally {
		stopGroup(child);
	}
	return { observed: observeClaude(events), log: events };
}

// A hook that ran leaves a start and a response in Claude's stream.
export function claudeHookEvents(events) {
	const counts = {};
	for (const event of events) {
		if (event.type !== 'system' || event.subtype !== 'hook_response') continue;
		counts[event.hook_event] ??= { responses: 0, failed: 0 };
		counts[event.hook_event].responses++;
		if (hookFailed(event)) counts[event.hook_event].failed++;
	}
	return counts;
}

// Codex does not print hook events from `exec`. Feedback a hook returned reaches the model, and the session file keeps
// it: edit feedback as additional context, a stop reminder as a hook prompt. A hook that ran and had nothing to say
// leaves no trace, so this counts feedback only.
export function codexHookFeedback(lines) {
	const feedback = { editContext: 0, stopPrompts: 0 };
	for (const line of lines) {
		const { payload } = line;
		if (payload?.internal_chat_message_metadata_passthrough?.content_item_kinds?.includes('hooks.additional_context'))
			feedback.editContext++;
		if (line.type === 'event_msg' && payload?.item?.type === 'HookPrompt') feedback.stopPrompts++;
	}
	return feedback;
}

export async function codexSessionLines(home, threadId) {
	const find = async (dir) => {
		for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
			const file = path.join(dir, entry.name);
			if (entry.isDirectory()) {
				const found = await find(file);
				if (found) return found;
			} else if (entry.name.endsWith(`${threadId}.jsonl`)) return file;
		}
		return null;
	};
	const file = threadId && (await find(path.join(home, 'sessions')));
	if (!file) return null;
	return (await fs.readFile(file, 'utf8'))
		.split('\n')
		.filter(Boolean)
		.map((line) => JSON.parse(line));
}

// A provider's scratch home for one run holds a copy of its subscription login and nothing else of the user's. The
// copy leaves with the run's last provider call. A login refreshed inside the copy cannot return to the original, so
// the record says when that happened. Stale scratch from an interrupted run is deleted before a new one is made.
async function scratchHome(runDir, name, login, files) {
	const dir = path.join(runDir, name);
	await fs.rm(dir, { recursive: true, force: true });
	await fs.mkdir(dir, { recursive: true, mode: 0o700 });
	await fs.writeFile(path.join(dir, files[0]), login, { mode: 0o600 });
	let closed = null;
	return {
		dir,
		async close() {
			if (closed) return closed;
			const copy = await fs.readFile(path.join(dir, files[0])).catch(() => null);
			for (const file of files) await fs.rm(path.join(dir, file), { force: true });
			closed = { authRefreshedInCopy: copy ? !copy.equals(login) : null };
			return closed;
		}
	};
}

// The Claude login is the subscription OAuth login. It is refused when it would expire during the run, because a
// refresh in the copy could rotate the token the original depends on.
export async function openClaudeHome(runDir, { minutes }) {
	const source = process.env.CLAUDE_CONFIG_DIR || path.join(homedir(), '.claude');
	const login = await fs.readFile(path.join(source, '.credentials.json')).catch(() => {
		throw new Error(`No Claude login in ${source}. Run claude and sign in.`);
	});
	let oauth = null;
	try {
		oauth = JSON.parse(login).claudeAiOauth;
	} catch {
		// Judged below.
	}
	if (!oauth?.accessToken)
		throw new Error('The Claude login is not a subscription login. This runner never uses a paid API key.');
	const left = Math.floor((oauth.expiresAt - Date.now()) / 60_000);
	if (left < minutes + 15)
		throw new Error(
			`The Claude login expires in ${left} minutes and the run needs ${minutes + 15}. Use claude once so it refreshes, then rerun.`
		);
	const home = await scratchHome(runDir, 'claude-home', login, ['.credentials.json', '.claude.json']);
	return { ...home, env: { ...providerEnv(), CLAUDE_CONFIG_DIR: home.dir } };
}

export async function workerSessions(checkout, home = homedir()) {
	return path.join(
		home,
		'.local/state/trooptotask-verification',
		createHash('sha256')
			.update(await fs.realpath(checkout))
			.digest('hex')
			.slice(0, 16)
	);
}

// Codex trusts the candidate as a project in the scratch config, so it reads the candidate's .codex/ files as it does
// in a checkout someone trusted.
export async function openCodexHome(runDir, candidate, { withholdTrust = false } = {}) {
	const source = process.env.CODEX_HOME || path.join(homedir(), '.codex');
	const login = await fs.readFile(path.join(source, 'auth.json')).catch(() => {
		throw new Error(`No Codex login in ${source}. Run codex login.`);
	});
	let mode = null;
	try {
		mode = JSON.parse(login).auth_mode;
	} catch {
		// Judged below.
	}
	if (mode !== 'chatgpt')
		throw new Error('The Codex login is not a ChatGPT subscription login. This runner never uses a paid API key.');
	const credentials = JSON.parse(login);
	if (credentials.tokens?.refresh_token) credentials.tokens.refresh_token = '';
	const config = withholdTrust ? {} : { projects: { [await fs.realpath(candidate)]: { trust_level: 'trusted' } } };
	const home = await scratchHome(runDir, 'codex-home', Buffer.from(JSON.stringify(credentials)), [
		'auth.json',
		'auth.json.lock'
	]);
	try {
		const sessions = await workerSessions(candidate);
		if (existsSync(sessions)) {
			const link = await workerSessions(candidate, home.dir);
			await fs.mkdir(path.dirname(link), { recursive: true });
			await fs.symlink(sessions, link);
		}
		await fs.writeFile(path.join(home.dir, 'config.toml'), stringify(config), { mode: 0o600 });
	} catch (error) {
		await home.close();
		throw error;
	}
	return { ...home, env: { ...providerEnv(), HOME: home.dir, CODEX_HOME: home.dir }, withholdTrust };
}

// A client for `codex app-server`, which reports what it loaded: hooks with their trust, MCP servers with their status,
// and each hook run as it happens.
function appServer(env, cwd) {
	const child = track(spawn('codex', ['app-server'], { cwd, env, detached: true, stdio: ['pipe', 'pipe', 'ignore'] }));
	const pending = new Map();
	let failure;
	function fail(error) {
		failure = error;
		for (const settle of pending.values()) settle({ error });
		pending.clear();
		stopGroup(child);
	}
	child.once('error', fail);
	child.stdin.on('error', fail);
	child.once('close', () => fail(new Error('the server exited')));
	const notifications = [];
	let id = 0;
	readLines(child, (line) => {
		let message;
		try {
			message = JSON.parse(line);
		} catch (error) {
			return fail(error);
		}
		if (message.id !== undefined && pending.has(message.id)) pending.get(message.id)(message);
		else notifications.push(message);
	});
	const send = (message) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
	return {
		notifications,
		get failed() {
			return Boolean(failure);
		},
		stop: () => stopGroup(child),
		call: (method, params) =>
			new Promise((resolve, reject) => {
				if (failure) return reject(failure);
				const call = ++id;
				const timer = setTimeout(() => fail(new Error(`codex app-server did not answer ${method}.`)), 90_000);
				pending.set(call, (message) => {
					clearTimeout(timer);
					if (message.error) reject(new Error(`codex app-server ${method}: ${message.error.message}`));
					else resolve(message.result);
				});
				send({ id: call, method, params });
			}),
		async start() {
			await this.call('initialize', { clientInfo: { name: 'trooptotask-regression-evals', version: '1' } });
			send({ method: 'initialized' });
			return this;
		}
	};
}

const listHooks = async (server, cwd) =>
	(await server.call('hooks/list', { cwds: [cwd] })).data
		.flatMap((entry) => entry.hooks)
		.filter((hook) => hook.source === 'project' && hook.sourcePath.startsWith(cwd));

async function trustHooks(home, hooks) {
	const file = path.join(home, 'config.toml');
	const config = parse(await fs.readFile(file, 'utf8'));
	config.hooks = { state: Object.fromEntries(hooks.map((hook) => [hook.key, { trusted_hash: hook.currentHash }])) };
	await fs.writeFile(file, stringify(config), { mode: 0o600 });
}

const settledServer = (entry) => entry && !['notStarted', 'starting', null].includes(entry.runtimeStatus);

async function codexServers(server, threadId, names) {
	const give = Date.now() + 10_000;
	const deadline = Date.now() + 75_000;
	let listed;
	for (;;) {
		listed = (await server.call('mcpServerStatus/list', { threadId, detail: 'toolsAndAuthOnly' })).data;
		const present = names.filter((name) => listed.some((entry) => entry.name === name));
		const waiting = present.some((name) => !settledServer(listed.find((entry) => entry.name === name)));
		if ((!waiting && (present.length === names.length || Date.now() > give)) || Date.now() > deadline) break;
		await sleep(500);
	}
	const startup = new Map(
		server.notifications
			.filter((note) => note.method === 'mcpServer/startupStatus/updated')
			.map((note) => [note.params.name, note.params])
	);
	return names.map((name) => {
		const entry = listed.find((candidate) => candidate.name === name);
		if (!entry) return { name, status: 'absent', error: null, tools: [] };
		const status = entry.runtimeStatus ?? startup.get(name)?.status ?? 'unknown';
		const error = startup.get(name)?.error ?? null;
		return { name, status, error, tools: Object.keys(entry.tools ?? {}) };
	});
}

// Trusts the candidate's own hooks the way /hooks does, then starts a thread in a fresh app server, which reads the
// config again, and runs one harmless command to see a hook fire. The thread is ephemeral and the server is stopped at
// the first hook, so no stop hook runs and nothing of the probe stays in the candidate or in a session file.
export async function probeCodex({ home, candidate, settings, required }) {
	const cwd = await fs.realpath(candidate);
	if (!home.withholdTrust) {
		const first = await appServer(home.env, cwd).start();
		try {
			await trustHooks(home.dir, await listHooks(first, cwd));
		} finally {
			first.stop();
		}
	}
	const server = await appServer(home.env, cwd).start();
	try {
		const hooks = (await listHooks(server, cwd)).map((hook) => ({
			event: hook.eventName,
			source: hook.sourcePath.slice(cwd.length + 1),
			trust: hook.trustStatus,
			enabled: hook.enabled
		}));
		const { thread } = await server.call('thread/start', {
			cwd,
			ephemeral: true,
			// Asking for a sandbox looser than the project's makes Codex trust the project and write that trust to the
			// config, which would hide an untrusted run from the probe.
			approvalPolicy: 'never',
			model: settings.model
		});
		const mcp = await codexServers(server, thread.id, required.mcp);
		const fired = [];
		if (required.hooks.length) {
			await server.call('turn/start', {
				threadId: thread.id,
				effort: 'low',
				input: [{ type: 'text', text: toolPrompt }]
			});
			const deadline = Date.now() + 3 * 60 * 1000;
			const done = () =>
				server.notifications.some((note) => ['hook/completed', 'turn/completed'].includes(note.method));
			while (!server.failed && !done() && Date.now() < deadline) await sleep(300);
			for (const { method, params } of server.notifications)
				if (method === 'hook/completed')
					fired.push({
						event: params.run.eventName,
						status: params.run.status,
						failed: !['completed', 'blocked'].includes(params.run.status)
					});
		}
		return {
			observed: { apiKeySource: null, hooks, mcp, fired },
			log: server.notifications.filter((note) => /^(hook|mcpServer)\//.test(note.method))
		};
	} finally {
		server.stop();
	}
}
