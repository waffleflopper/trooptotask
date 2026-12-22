#!/usr/bin/env node
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { commandArguments, runTool } from './cli-output.mjs';
import { plan } from './plan.mjs';
import { performanceArguments } from './performance.mjs';
import { reproduce } from './reproduce.mjs';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import {
	repository,
	sessionPath,
	sessions,
	root,
	browser,
	recording,
	candidate,
	readJSON,
	writeJSON,
	environment,
	cleanEnvironment,
	Blocked,
	sleep,
	processIdentity,
	stopOwnedProcess,
	terminateOwnedGroup,
	profileProcess,
	launchOptions,
	restartOptions,
	assertWorkerSession
} from './core.mjs';

let worker, command, args, session;
try {
	const parsed = commandArguments(process.argv.slice(2));
	worker = parsed.worker;
	[command = 'help', ...args] = parsed.args;
	session = sessionPath(worker);
} catch (error) {
	console.log(JSON.stringify({ status: 'BLOCKED', code: error.code, message: error.message }));
	process.exit(2);
}

const help = `TroopToTask verification — owned synthetic production app + persistent Chrome DevTools MCP

npm run verify:app -- <command> [--worker 1|2]

plan [--base REF] [AREA|RECIPE|PATH ...]
                      Offline JSON plan of journeys, invariant tests and database checks. An area, recipe or
                      recipe prefix selects those recipes; other terms are changed paths to map. With
                      no terms, maps the changes since merge-base(REF, HEAD) (default main) plus
                      uncommitted and untracked files. No worker needed. Review manual gaps and recipe
                      scenario and actor line numbers. PASS means planned only. Always run gate and build
reproduce REPORT.json
                      Offline JSON reproduction plan for a sanitized Platform Errors report (origin, kind, route
                      template, method, code, expected behavior, synthetic steps; nothing else). Maps the route to
                      recipes and checks, states the Errors group a real reproduction should produce and drafts a
                      fix handoff. Rejects unknown fields, identifiers, links and tokens without echoing them.
                      No worker needed
setup                 Detect Chrome >=149, or install pinned Chrome for Testing; never personal profiles
info                  Read-only dependency/candidate/worker summary, including ffmpeg for recordings
launch [--passkeys] [--browser-timezone IANA]
                      Copy this candidate, create isolated provider/fixtures, build, launch app and browser.
                      The app always runs in UTC like production; the browser runs in the named zone
                      (default: host zone), so the viewer's day can differ from the server's.
                      --passkeys turns PASSKEYS_ENABLED on and serves the app as http://localhost:PORT;
                      it needs Supabase CLI 2.103.0 or later first on PATH
doctor                Prove app/provider ownership and current candidate; reports appTimeZone and browserTimeZone
rebuild               Rebuild and serve the current checkout on the same origin, keeping provider data,
                      browser pages and sign-ins, and reload open app pages (~20s). A supabase/ or
                      scripts/verification change needs restart
restart [--passkeys] [--browser-timezone IANA]
                      Cleanup this worker, then launch the current candidate with fresh data. The browser
                      keeps the previous session's zone unless the flag names another, and a passkey
                      worker stays one
login ACTOR           New context signed in as any fixture actor (manager, viewer, scoped, foreign,
                      calendarOperate, ...) with a provider session; no app /auth/ request
tools                 Native DevTools tool names, descriptions, and JSON argument schemas
tool NAME '{...}' [--text] [--save PATH]
                      Call a native tool; --text unwraps MCP text, --save writes under .verification/evidence/
mcp                   Stdio MCP proxy for the running owned worker; register this project-local command
performance SCENARIO [--samples N] [--baseline REF] [--actor ROLE] [--cache warm|cold]
            [--viewport WxH] [--timeout MS] [--delay URL_PART=MS] [--trace]
                      Advisory timing of dashboard, calendar-month or training-matrix: start action to usable
                      content to a confirmed click, with browser requests, server provider reads and main-thread
                      work. --baseline builds REF beside the candidate on this worker and alternates samples
                      (ABBA) against the same data. --delay holds matching browser requests to prove the report
                      sees a known delay. Writes summary.json and samples.json under .verification/evidence/
                      performance/. INCONCLUSIVE when any sample misses its end state
cleanup               Stop exact owned processes/provider; retain captured evidence

Examples:
  npm run verify:app -- tool list_pages '{}'
  npm run verify:app -- tool take_snapshot '{"pageId":1}'
  npm run verify:app -- tool list_console_messages '{"pageId":1}'
  npm run verify:app -- tool list_network_requests '{"pageId":1}'
  npm run verify:app -- tool take_screenshot '{"pageId":1}'

Native MCP supplies click/fill/press_key, wait_for, DOM/a11y snapshots, network request/response,
console, screenshots, and screencast_start/screencast_stop (needs ffmpeg; info
reports it, files stay under .verification/evidence, cleanup stops a running recording). Use tools for schemas, not one-off browser scripts.
The browser only allows the owned app/provider origins. No attach-to-URL/profile option exists.
VERIFY_WORKER supplies the default worker; --worker overrides it.
JSON stdout (except help and tool --text); exit 0 success, 1 behavioral FAIL, 2 BLOCKED/INCONCLUSIVE.
Private state: ${sessions}
Evidence: ${path.join(root, 'evidence')} (survives cleanup; review artifacts for secrets before sharing)
`;

async function request(input, timeout = 180000) {
	let state;
	try {
		state = await readJSON(path.join(session, 'session.json'));
	} catch {
		throw new Blocked('NOT_LAUNCHED', 'No owned session. Run launch first.');
	}
	await assertWorkerSession(state, worker, session);
	try {
		const owner = state.supervisor && (await processIdentity(state.supervisor.pid));
		if (!owner || owner.start !== state.supervisor.start || owner.command !== state.supervisor.command)
			throw new Error('Supervisor absent or replaced');
		const response = await fetch(`http://127.0.0.1:${state.controlPort}`, {
			method: 'POST',
			headers: { Authorization: `Bearer ${state.token}`, 'Content-Type': 'application/json' },
			body: JSON.stringify(input),
			signal: AbortSignal.timeout(timeout)
		});
		if (!response.ok || response.headers.get('X-T2T-Session') !== state.id) throw new Error('Foreign target');
		return await response.json();
	} catch {
		throw new Blocked(
			'UNOWNED_OR_UNAVAILABLE',
			'Owned supervisor did not authenticate/respond. Refusing to drive this port. Inspect state and cleanup; never attach to another process.'
		);
	}
}
async function launch(options) {
	if (process.platform !== 'linux')
		throw new Blocked(
			'PLATFORM',
			'Owned supervisor currently requires Linux /proc and local Docker. Run on the Linux workstation; no browser or provider was started.'
		);
	await fs.mkdir(sessions, { recursive: true, mode: 0o700 });
	try {
		await fs.mkdir(session, { mode: 0o700 });
	} catch {
		throw new Blocked(
			'WORKER_BUSY',
			'Worker already owns state. Use doctor or cleanup; use worker 2 for independent verification.'
		);
	}
	await writeJSON(path.join(session, 'session.json'), {
		repository,
		worker,
		id: randomUUID(),
		token: randomUUID(),
		phase: 'starting',
		...options
	});
	const log = await fs.open(path.join(session, 'supervisor.log'), 'a', 0o600);
	const child = spawn(process.execPath, [path.join(repository, 'scripts/verification/daemon.mjs'), session], {
		cwd: repository,
		env: cleanEnvironment(),
		detached: true,
		stdio: ['ignore', log.fd, log.fd]
	});
	child.unref();
	await log.close();
	const identity = await processIdentity(child.pid);
	await writeJSON(path.join(session, 'launcher.json'), { identity });
	for (let attempt = 0; attempt < 1200; attempt++) {
		const state = await readJSON(path.join(session, 'session.json'));
		if (state.phase === 'running') return await request({ command: 'doctor' });
		if (state.failure) throw new Blocked(state.failure.code, state.failure.message);
		const current = identity && (await processIdentity(identity.pid));
		if (!current || current.start !== identity.start || current.command !== identity.command)
			throw new Blocked(
				'LAUNCH_EXITED',
				'Supervisor exited before recording a result. Inspect private supervisor.log, then cleanup.'
			);
		await sleep(500);
	}
	throw new Blocked(
		'LAUNCH_TIMEOUT',
		'Launch still pending after ten minutes. Inspect private supervisor.log; do not launch over this worker.'
	);
}
async function cleanup() {
	let state;
	try {
		state = await readJSON(path.join(session, 'session.json'));
	} catch (error) {
		if (error.code === 'ENOENT') {
			try {
				await fs.rmdir(session);
			} catch (missing) {
				if (missing.code !== 'ENOENT')
					throw new Blocked(
						'ORPHAN_STATE',
						'Unmarked non-empty worker directory; refusing to delete unknown resources. Inspect its owner.'
					);
			}
			return { status: 'PASS', phase: 'absent' };
		}
		throw error;
	}
	if (state.repository !== repository || state.worker !== worker)
		throw new Blocked('OWNERSHIP', 'Foreign session marker; no resources changed.');
	if (!state.supervisor) {
		try {
			state.supervisor = (await readJSON(path.join(session, 'launcher.json'))).identity;
		} catch {
			throw new Blocked('LAUNCH_PENDING', 'Launcher has not registered ownership yet. Retry cleanup shortly.');
		}
		if (!state.supervisor) state.phase = 'blocked';
	}
	const owner = state.supervisor && (await processIdentity(state.supervisor.pid));
	const alive = owner && owner.start === state.supervisor.start && owner.command === state.supervisor.command;
	if (state.phase === 'starting' && !state.supervisor)
		throw new Blocked(
			'LAUNCH_PENDING',
			'Supervisor has not registered ownership yet. Retry cleanup after startup or inspect supervisor.log.'
		);
	if (state.phase === 'starting' && alive) await terminateOwnedGroup(state.supervisor);
	if (state.phase === 'running' && alive) {
		const result = await request({ command: 'cleanup' });
		if (result.status !== 'PASS') return result;
	} else if (state.phase !== 'cleaned') {
		if (alive && state.phase !== 'starting')
			throw new Blocked('SUPERVISOR_ALIVE', 'Supervisor is still cleaning up; retry after it exits.');
		await stopOwnedProcess(state.mcpProcess);
		await stopOwnedProcess(state.browserProcess ?? (await profileProcess(path.join(session, 'chrome-profile'))));
		await stopOwnedProcess(state.appProcess);
		await stopOwnedProcess(state.baselineProcess);
		try {
			await fs.access(path.join(session, 'environment.json'));
			await environment('cleanup', session);
		} catch (error) {
			if (error.code !== 'ENOENT') throw error;
		}
	}
	if (state.phase === 'cleaned' && alive) await stopOwnedProcess(state.supervisor);
	await fs.rm(session, { recursive: true });
	return { status: 'PASS', phase: 'cleaned', evidence: path.join(root, 'evidence') };
}

try {
	const options = command === 'launch' ? launchOptions(args) : {};
	let result;
	let toolText;
	if (['help', '--help', '-h'].includes(command)) {
		console.log(help);
	} else {
		switch (command) {
			case 'plan':
				result = await plan(args);
				break;
			case 'reproduce':
				result = await reproduce(args);
				break;
			case 'setup':
				result = { status: 'PASS', browser: await browser(true) };
				break;
			case 'info':
				result = {
					status: 'PASS',
					repository,
					candidate: await candidate(),
					worker,
					browser: await browser(),
					recording: await recording(),
					session
				};
				break;
			case 'launch':
				result = await launch(options);
				break;
			case 'restart': {
				const previous = await readJSON(path.join(session, 'session.json')).catch(() => null);
				const restart = restartOptions(args, previous);
				const stopped = await cleanup();
				if (stopped.status !== 'PASS') {
					result = stopped;
					break;
				}
				result = await launch(restart);
				break;
			}
			case 'cleanup':
				result = await cleanup();
				break;
			case 'doctor':
			case 'rebuild':
			case 'tools':
				result = await request({ command });
				break;
			case 'login':
				result = await request({ command, role: args[0] });
				break;
			case 'performance':
				performanceArguments(args);
				result = await request({ command, args }, 60 * 60 * 1000);
				break;
			case 'tool': {
				const invoked = await runTool(args, request, path.join(root, 'evidence'));
				result = invoked.result;
				toolText = invoked.output;
				break;
			}
			case 'mcp': {
				const [{ Server }, { StdioServerTransport }, { CallToolRequestSchema, ListToolsRequestSchema }] =
					await Promise.all([
						import('@modelcontextprotocol/sdk/server/index.js'),
						import('@modelcontextprotocol/sdk/server/stdio.js'),
						import('@modelcontextprotocol/sdk/types.js')
					]);
				const server = new Server(
					{ name: 'trooptotask-owned-devtools', version: '1.0.0' },
					{ capabilities: { tools: {} } }
				);
				server.setRequestHandler(ListToolsRequestSchema, async () => {
					const value = await request({ command: 'tools' });
					if (!value.tools) throw new Error(value.message);
					return value;
				});
				server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
					const value = await request({ command: 'tool', name: params.name, args: params.arguments });
					return value.content ? value : { isError: true, content: [{ type: 'text', text: JSON.stringify(value) }] };
				});
				await server.connect(new StdioServerTransport());
				break;
			}
			default:
				throw new Blocked('COMMAND', 'Unknown command. Run npm run verify:app -- --help.');
		}
		if (result) {
			console.log(toolText ?? JSON.stringify(result, null, 2));
			process.exitCode =
				result.status === 'FAIL' || result.isError ? 1 : ['BLOCKED', 'INCONCLUSIVE'].includes(result.status) ? 2 : 0;
		}
	}
} catch (error) {
	console.log(
		JSON.stringify({
			status: 'BLOCKED',
			code: error.code ?? 'HARNESS',
			message:
				error instanceof Blocked
					? error.message
					: 'Invalid command or unavailable prerequisite. Run --help and inspect private session logs.'
		})
	);
	process.exitCode = 2;
}
