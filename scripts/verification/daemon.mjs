import * as fs from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import {
	repository,
	root,
	candidate,
	candidateSnapshot,
	candidateChanges,
	assertCurrentCandidate,
	snapshot,
	readJSON,
	writeJSON,
	cleanEnvironment,
	browserEnvironment,
	browser,
	recording,
	recordingTransition,
	reservePort,
	environment,
	runLogged,
	completed,
	execute,
	Blocked,
	processIdentity,
	profileProcess,
	stopOwnedProcess,
	sleep,
	preferIPv4Loopback
} from './core.mjs';
import { seed } from './fixtures.mjs';
import { driver, assertOwnedNavigation, assertRecordingPath, textContent } from './browser.mjs';
import { openCapturedLink } from './outbound-controls.mjs';
import { capturePrint } from './print-capture.mjs';
import { pointerDrag } from './pointer-drag.mjs';
import { virtualAuthenticator } from './virtual-authenticator.mjs';
import { sessionPage } from './provider-session.mjs';
import { performanceArguments, runPerformance } from './performance.mjs';

const session = process.argv[2];
const state = await readJSON(path.join(session, 'session.json'));
state.supervisor = await processIdentity(process.pid);
await writeJSON(path.join(session, 'session.json'), state);
let app, appEnv, client, transport, server, port;
const verified = new Map();
let sourceControl, sourceControlConfig;
let ownedOrigins = [];
let recordingActive = false;
const evidenceDirectory = path.join(root, 'evidence');
let closing = false;
let interrupted = false;
for (const sig of ['SIGTERM', 'SIGINT'])
	process.on(sig, async () => {
		interrupted = true;
		if (state.phase === 'running') {
			try {
				await cleanup();
				process.exit(0);
			} catch {
				process.exit(2);
			}
		}
	});
function continuing() {
	if (interrupted) throw new Blocked('INTERRUPTED', 'Launch interrupted; owned cleanup attempted.');
}
async function sourceRequest(control, token, action, options) {
	if (!control)
		throw new Blocked('SOURCE_CONTROL', 'Owned server source control is unavailable; run rebuild or restart.');
	const response = await fetch(`http://127.0.0.1:${control.port}`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
		body: JSON.stringify({ ...options, action }),
		signal: AbortSignal.timeout(5000)
	});
	if (!response.ok || response.headers.get('X-T2T-Session') !== state.id)
		throw new Blocked('SOURCE_CONTROL', 'Owned server source control did not authenticate.');
	return response.json();
}
const serverSource = (action, options = {}) => sourceRequest(sourceControl, sourceControlConfig.token, action, options);
async function openMailLink({ pageId, email, kind, ordinal }) {
	const captured = await serverSource('mail-link', { email, kind, ordinal });
	if (captured.status !== 'PASS') throw new Blocked('MAIL_LINK', captured.message);
	try {
		const opened = await openCapturedLink({ captured, origin: state.origin, pageId, call, textContent });
		return { status: 'PASS', pageId, email, kind, ...opened };
	} catch (error) {
		throw new Blocked('MAIL_LINK', error.message);
	}
}
async function cleanup() {
	if (closing) throw new Blocked('CLEANUP_PENDING', 'Cleanup is already in progress; wait and inspect info.');
	closing = true;
	try {
		await port?.release();
		port = undefined;
		if (sourceControl && app?.exitCode === null && !app.signalCode) {
			await Promise.allSettled(['restore', 'mail-restore', 'fault-restore'].map((action) => serverSource(action)));
		}
		if (recordingActive) {
			await call('screencast_stop', {}, 15000).catch(() => undefined);
		}
		const results = await Promise.allSettled([
			(async () => {
				const mcpProcess = state.mcpProcess ?? (transport?.pid && (await processIdentity(transport.pid)));
				try {
					await client?.close();
				} finally {
					await stopOwnedProcess(mcpProcess);
				}
			})(),
			stopOwnedProcess(state.appProcess),
			stopOwnedProcess(state.baselineProcess),
			stopOwnedProcess(state.browserProcess)
		]);
		try {
			await fs.access(path.join(session, 'environment.json'));
			await environment('cleanup', session);
		} catch (error) {
			if (error.code !== 'ENOENT') throw error;
		}
		if (results.some((result) => result.status === 'rejected'))
			throw new Blocked('CLEANUP_INCOMPLETE', 'A process cleanup failed; state retained for retry.');
		state.phase = 'cleaned';
		await writeJSON(path.join(session, 'session.json'), state);
	} finally {
		closing = false;
	}
}
let providerCheckedAt = 0;
let reloadPending = false;
async function fresh() {
	if (state.phase !== 'running' || !app || app.exitCode !== null || app.signalCode)
		throw new Blocked('APP_UNAVAILABLE', 'Owned production app is unavailable. Run rebuild or restart.');
	if (reloadPending) throw new Blocked('PAGE_RELOAD', 'Open pages still run the previous build; run rebuild again.');
	assertCurrentCandidate(await candidateChanges(state.candidateFiles, verified));
	if (Date.now() - providerCheckedAt > 30000) {
		await environment('status', session);
		providerCheckedAt = Date.now();
	}
}
async function call(name, args = {}, timeout = 45000) {
	assertOwnedNavigation(name, args, ownedOrigins);
	await assertRecordingPath(name, args, evidenceDirectory);
	const result = await client.callTool({ name, arguments: args }, undefined, { timeout });
	if (result.isError)
		throw new Blocked(
			'DEVTOOLS_TOOL',
			`${name} failed: ${result.content
				?.filter((c) => c.type === 'text')
				.map((c) => c.text)
				.join(' ')
				.slice(0, 1200)}`
		);
	const change = recordingTransition(name, result);
	if (change) recordingActive = change === 'started';
	return result;
}

async function copyCandidate() {
	const source = await candidateSnapshot();
	const copy = path.join(session, 'app');
	await fs.rm(copy, { recursive: true, force: true });
	await snapshot(copy);
	if ((await candidate(copy)) !== source.digest || (await candidate()) !== source.digest)
		throw new Blocked('COPY_RACE', 'Candidate changed while copying; retry once the checkout is quiet.');
	state.candidate = source.digest;
	state.candidateFiles = source.files;
	state.revision = (await execute('git', ['rev-parse', 'HEAD'], { cwd: repository })).stdout.trim();
	verified.clear();
}
const appResponds = (url) =>
	fetch(url, { signal: AbortSignal.timeout(2000) }).then(
		(response) => response.ok,
		() => false
	);
async function buildApp(copy, env, directory) {
	await completed(
		await runLogged(
			process.execPath,
			[path.join(copy, 'node_modules/vite/bin/vite.js'), 'build'],
			copy,
			env,
			path.join(directory, 'build.log')
		),
		'Production build'
	);
}
async function serveApp(copy, origin, env, directory, record) {
	const candidateHarness = path.join(session, 'app', 'scripts/verification');
	const sourcePreload = pathToFileURL(path.join(candidateHarness, 'server-source-control.mjs'));
	sourcePreload.searchParams.set('config', path.join(directory, 'server-source-control.json'));
	await fs.rm(path.join(directory, 'server-source-control-ready.json'), { force: true });
	const served = await runLogged(
		process.execPath,
		[
			'--import',
			sourcePreload.href,
			'--import',
			pathToFileURL(path.join(candidateHarness, 'preview-streaming.mjs')).href,
			path.join(copy, 'node_modules/vite/bin/vite.js'),
			'preview',
			'--host',
			'127.0.0.1',
			'--port',
			new URL(origin).port,
			'--strictPort'
		],
		copy,
		env,
		path.join(directory, 'app.log')
	);
	await record(served, await processIdentity(served.pid));
	for (let attempt = 0; ; attempt++) {
		if (served.exitCode !== null || attempt > 100)
			throw new Blocked('APP_START', `Production preview did not start on ${origin}. Inspect private app.log.`);
		if (await appResponds(origin + '/auth/login')) break;
		await sleep(200);
	}
	const control = await readJSON(path.join(directory, 'server-source-control-ready.json'));
	if (control.sessionId !== state.id || !Number.isInteger(control.port))
		throw new Blocked('SOURCE_CONTROL', 'Server source control does not belong to this verification session.');
	return control;
}
async function buildAndServe() {
	const copy = path.join(session, 'app');
	await buildApp(copy, appEnv, session);
	continuing();
	sourceControl = await serveApp(copy, state.origin, appEnv, session, async (served, identity) => {
		app = served;
		state.appProcess = identity;
		await writeJSON(path.join(session, 'session.json'), state);
	});
	await serverSource('state');
}
async function baselineArm(ref) {
	if (!state.baselineOrigin)
		throw new Blocked('BASELINE_ORIGIN', 'This worker launched without a baseline origin; run restart.');
	let revision;
	try {
		revision = (
			await execute('git', ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`], { cwd: repository })
		).stdout.trim();
	} catch {
		throw new Blocked('BASELINE_REF', `${ref} is not a commit in this checkout.`);
	}
	const directory = path.join(session, 'baselines', revision);
	const copy = path.join(directory, 'app');
	const built = path.join(directory, 'built');
	const env = { ...appEnv, APP_PUBLIC_ORIGIN: state.baselineOrigin };
	if (!(await fs.stat(built).catch(() => null))) {
		await fs.rm(directory, { recursive: true, force: true });
		await fs.mkdir(copy, { recursive: true, mode: 0o700 });
		const archive = path.join(directory, 'source.tar');
		await execute('git', ['archive', '--format=tar', '-o', archive, revision], { cwd: repository });
		await execute('tar', ['-xf', archive, '-C', copy]);
		await fs.rm(archive);
		await fs.symlink(path.join(repository, 'node_modules'), path.join(copy, 'node_modules'), 'dir');
		await buildApp(copy, env, directory);
		await fs.writeFile(built, revision, { mode: 0o600 });
	}
	const config = { ...sourceControlConfig, token: randomBytes(32).toString('hex') };
	await writeJSON(path.join(directory, 'server-source-control.json'), config);
	const control = await serveApp(copy, state.baselineOrigin, env, directory, async (_served, identity) => {
		state.baselineProcess = identity;
		await writeJSON(path.join(session, 'session.json'), state);
	});
	const shared = (
		await execute('git', ['diff', '--name-only', revision, '--', 'supabase', 'package-lock.json'], { cwd: repository })
	).stdout.trim();
	return {
		arm: {
			name: 'baseline',
			ref,
			revision,
			origin: state.baselineOrigin,
			serverSource: (action, options = {}) => sourceRequest(control, config.token, action, options)
		},
		warnings: shared
			? [
					`The baseline runs against the candidate's database and installed packages, which differ from ${ref}: ${shared.split('\n').slice(0, 5).join(', ')}.`
				]
			: []
	};
}
async function stopBaseline() {
	if (!state.baselineProcess) return;
	await stopOwnedProcess(state.baselineProcess);
	state.baselineProcess = undefined;
	await writeJSON(path.join(session, 'session.json'), state);
}
async function reloadAppPages() {
	const origin = new URL(state.origin).origin;
	const pages = textContent(await call('list_pages', {}, 5000))
		.split('\n')
		.flatMap((line) => {
			const pageId = Number(line.match(/^(\d+):/)?.[1]);
			const address = line.match(/https?:\/\/\S+/)?.[0];
			return Number.isInteger(pageId) && address && new URL(address).origin === origin ? [pageId] : [];
		});
	const failed = [];
	for (const pageId of pages)
		if (/^Unable to /m.test(textContent(await call('navigate_page', { pageId, type: 'reload' })))) failed.push(pageId);
	if (failed.length)
		throw new Blocked('PAGE_RELOAD', `Pages ${failed.join(', ')} still run the previous build; run rebuild again.`);
	reloadPending = false;
	return pages;
}
const loadedPerCall =
	/^scripts\/verification\/(cli|cli-output|plan|server-source-control|preview-streaming)\.mjs$|\.test\.|\/test_[^/]*\.py$/;
const needsRestart = (file) =>
	file.startsWith('supabase/') || (file.startsWith('scripts/verification/') && !loadedPerCall.test(file));
async function rebuild() {
	const changed = await candidateChanges(state.candidateFiles, verified);
	const serving = app && app.exitCode === null && !app.signalCode;
	if (serving && !changed.length)
		return {
			status: 'PASS',
			rebuilt: false,
			candidate: state.candidate,
			...(reloadPending ? { reloaded: await reloadAppPages() } : {})
		};
	const loaded = changed.filter(needsRestart);
	if (loaded.length)
		throw new Blocked(
			'RESTART_REQUIRED',
			`The provider, seed or running harness changed (${loaded.slice(0, 5).join(', ')}); run restart.`
		);
	if (sourceControl)
		await Promise.allSettled(['restore', 'mail-restore', 'fault-restore'].map((action) => serverSource(action)));
	sourceControl = undefined;
	const forgetApp = async () => {
		await stopOwnedProcess(state.appProcess);
		state.appProcess = undefined;
		await writeJSON(path.join(session, 'session.json'), state);
	};
	await forgetApp();
	app = undefined;
	try {
		await copyCandidate();
		await buildAndServe();
	} catch (error) {
		sourceControl = undefined;
		if (app) await forgetApp().catch(() => {});
		app = undefined;
		throw error;
	}
	reloadPending = true;
	const reloaded = await reloadAppPages();
	return { status: 'PASS', rebuilt: true, candidate: state.candidate, changed: changed.slice(0, 20), reloaded };
}

// Older CLIs do not pass the passkey settings to the local auth server.
async function assertPasskeyProvider() {
	const version = (await execute('supabase', ['--version'], { env: cleanEnvironment() })).stdout.trim();
	const [major, minor] = version.split('.').map(Number);
	if (!(major > 2 || (major === 2 && minor >= 103)))
		throw new Blocked(
			'PASSKEY_CLI',
			`launch --passkeys needs Supabase CLI 2.103.0 or later first on PATH; found ${version}.`
		);
}

try {
	if (state.passkeys) {
		preferIPv4Loopback();
		await assertPasskeyProvider();
	}
	state.browser = await browser(true);
	state.recording = await recording();
	continuing();
	await copyCandidate();
	port = await reservePort();
	// WebAuthn refuses an IP address as relying party, so a passkey worker's one origin is localhost.
	state.origin = `http://${state.passkeys ? 'localhost' : '127.0.0.1'}:${port.port}`;
	const baselinePort = await reservePort();
	state.baselineOrigin = `http://127.0.0.1:${baselinePort.port}`;
	await baselinePort.release();
	await writeJSON(path.join(session, 'session.json'), state);
	await environment('create', session, state.origin);
	continuing();
	const provider = await readJSON(path.join(session, 'provider.json'));
	ownedOrigins = [new URL(state.origin).origin, new URL(provider.API_URL).origin];
	const fixture = await seed(session);
	sourceControlConfig = {
		sessionId: state.id,
		providerUrl: provider.API_URL,
		orgId: fixture.ids.orgA,
		token: randomBytes(32).toString('hex'),
		mailApiKey: randomBytes(24).toString('hex'),
		webhookSecret: `whsec_${randomBytes(24).toString('base64')}`
	};
	const sourceConfigPath = path.join(session, 'server-source-control.json');
	await writeJSON(sourceConfigPath, sourceControlConfig);
	const cleanupSecret = randomBytes(32).toString('hex');
	await writeJSON(path.join(session, 'archive-cleanup.json'), { secret: cleanupSecret });
	appEnv = {
		...cleanEnvironment(),
		PUBLIC_SUPABASE_URL: provider.API_URL,
		PUBLIC_SUPABASE_ANON_KEY: provider.ANON_KEY,
		SUPABASE_SERVICE_ROLE_KEY: provider.SERVICE_ROLE_KEY,
		RESEND_API_KEY: sourceControlConfig.mailApiKey,
		RESEND_FROM_EMAIL: 'verify@example.test',
		RESEND_WEBHOOK_SECRET: sourceControlConfig.webhookSecret,
		ACCOUNT_SETUP_LINK_SECRET: randomBytes(32).toString('hex'),
		ACCOUNT_SETUP_SESSION_SECRET: randomBytes(32).toString('hex'),
		CLEANUP_SECRET: cleanupSecret,
		APP_PUBLIC_ORIGIN: state.origin,
		PUBLIC_APP_ORIGIN: '',
		PUBLIC_SITE_URL: '',
		APP_PUBLIC_ORIGIN_ALLOWLIST: '',
		NODE_ENV: 'production',
		TZ: 'UTC',
		...(state.passkeys ? { PASSKEYS_ENABLED: 'true' } : {})
	};
	await port.release();
	port = undefined;
	await buildAndServe();
	client = new Client({ name: 'trooptotask-verification', version: '1.0.0' });
	transport = new StdioClientTransport({
		command: process.execPath,
		args: [
			path.join(repository, 'node_modules/chrome-devtools-mcp/build/src/bin/chrome-devtools-mcp.js'),
			'--headless',
			'--experimentalStructuredContent',
			'--chrome-arg=--remote-debugging-port=0',
			// The app listens on 127.0.0.1 only, so localhost must never resolve to another listener on ::1.
			...(state.passkeys ? ['--chrome-arg=--host-resolver-rules=MAP localhost 127.0.0.1'] : []),
			`--executablePath=${state.browser.executable}`,
			`--userDataDir=${path.join(session, 'chrome-profile')}`,
			'--no-usage-statistics',
			'--no-performance-crux',
			'--experimentalScreencast',
			'--experimentalScreencastFps=30',
			'--redactNetworkHeaders',
			`--workspace=${root}`,
			`--allowedUrlPattern=${state.origin}/*`,
			`--allowedUrlPattern=${state.baselineOrigin}/*`,
			`--allowedUrlPattern=${provider.API_URL}/*`
		],
		env: browserEnvironment(state.browserTimeZone),
		stderr: 'pipe'
	});
	await client.connect(transport);
	transport.stderr?.resume();
	await call('list_pages');
	continuing();
	state.mcpProcess = await processIdentity(transport.pid);
	state.browserProcess = await profileProcess(path.join(session, 'chrome-profile'));
	if (!state.browserProcess)
		throw new Blocked('BROWSER_OWNER', 'Cannot establish ownership of the verification browser.');
	state.phase = 'running';
	const signedInPage = (input) => sessionPage({ state, session, input, call, provider });
	const drive = driver(call, state, fixture, signedInPage);
	let queue = Promise.resolve();
	server = createServer((req, res) => {
		if (req.method !== 'POST' || req.headers.authorization !== `Bearer ${state.token}` || req.headers.origin) {
			res.writeHead(403);
			res.end();
			return;
		}
		let body = '';
		req.on('data', (chunk) => {
			body += chunk;
			if (body.length > 1024 * 1024) req.destroy();
		});
		req.on('end', () => {
			queue = queue
				.catch(() => {})
				.then(async () => {
					let result;
					try {
						const input = JSON.parse(body);
						if (input.command === 'cleanup') {
							await cleanup();
							result = { status: 'PASS', phase: 'cleaned' };
						} else if (input.command === 'rebuild') {
							result = await rebuild();
						} else {
							await fresh();
							switch (input.command) {
								case 'doctor':
									await environment('status', session);
									try {
										const response = await fetch(`${state.origin}/auth/login`, {
											signal: AbortSignal.timeout(5000),
											redirect: 'error'
										});
										await response.body?.cancel();
										if (!response.ok) throw new Error('App endpoint did not succeed');
									} catch {
										throw new Blocked(
											'APP_ENDPOINT_UNAVAILABLE',
											'Owned login endpoint did not respond successfully. Inspect app.log, then restart.'
										);
									}
									try {
										await call('list_pages', {}, 5000);
									} catch {
										throw new Blocked(
											'DEVTOOLS_UNAVAILABLE',
											'Owned DevTools cannot list browser pages. Cleanup and launch again before driving.'
										);
									}
									result = {
										status: 'PASS',
										candidate: state.candidate,
										origin: state.origin,
										browser: state.browser,
										recording: state.recording,
										revision: state.revision,
										session: state.id,
										appTimeZone: 'UTC',
										browserTimeZone: state.browserTimeZone ?? 'host'
									};
									break;
								case 'tools':
									result = await client.listTools();
									break;
								case 'tool':
									result = await call(input.name, input.args, Math.max(45000, (input.args?.timeout ?? 0) + 5000));
									break;
								case 'login':
									result = await drive.login(input.role);
									break;
								case 'server-source':
									if (!['arm', 'state', 'release', 'restore'].includes(input.action))
										throw new Blocked('COMMAND', 'Use server-source arm, state, release or restore.');
									result = await serverSource(input.action, {
										table: input.table,
										mode: input.mode,
										ordinal: input.ordinal,
										holdMs: input.holdMs
									});
									break;
								case 'mail':
									if (!['state', 'fail', 'restore'].includes(input.action))
										throw new Blocked('COMMAND', 'Use mail state, fail or restore.');
									result = await serverSource(
										input.action === 'fail' ? 'mail-arm' : `mail-${input.action}`,
										input.action === 'fail' ? { mode: 'fail', kind: input.kind, count: input.count } : {}
									);
									break;
								case 'mail-link':
									result = await openMailLink(input);
									break;
								case 'fault':
									if (!['arm', 'release', 'state', 'restore'].includes(input.action))
										throw new Blocked('COMMAND', 'Use fault arm, release, state or restore.');
									result = await serverSource(`fault-${input.action}`, { name: input.name, ordinal: input.ordinal });
									break;
								case 'print-capture':
									result = await capturePrint({ state, session, input, call });
									break;
								case 'passkey-authenticator':
									result = await virtualAuthenticator({ state, session, input, call });
									break;
								case 'pointer-drag':
									result = await pointerDrag({ state, session, input, call });
									break;
								case 'session-page':
									result = await signedInPage(input);
									break;
								case 'performance': {
									const options = performanceArguments(input.args ?? []);
									const arms = [
										{
											name: 'candidate',
											origin: state.origin,
											revision: state.revision,
											candidate: state.candidate,
											serverSource
										}
									];
									try {
										const baseline = options.baseline ? await baselineArm(options.baseline) : null;
										if (baseline) arms.unshift(baseline.arm);
										result = await runPerformance({
											state,
											session,
											call,
											fixture,
											provider,
											arms,
											options,
											warnings: baseline?.warnings ?? [],
											sessionPage: signedInPage,
											evidenceDirectory
										});
									} finally {
										await stopBaseline();
									}
									break;
								}
								default:
									throw new Blocked('COMMAND', 'Unknown command. Run --help.');
							}
						}
					} catch (error) {
						result = {
							status: error.code === 'URL_NOT_OWNED' ? 'BLOCKED' : 'INCONCLUSIVE',
							code: error.code ?? 'HARNESS',
							message:
								error instanceof Blocked
									? error.message
									: 'Harness operation unavailable. Inspect private logs; do not approve the candidate.'
						};
					}
					res.setHeader('Content-Type', 'application/json');
					res.setHeader('X-T2T-Session', state.id);
					res.end(JSON.stringify(result));
					if (state.phase === 'cleaned') server.close(() => process.exit(0));
				});
		});
	});
	await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
	state.controlPort = server.address().port;
	state.pid = process.pid;
	await writeJSON(path.join(session, 'session.json'), state);
} catch (error) {
	state.phase = 'blocked';
	state.failure = {
		code: error.code ?? 'LAUNCH',
		message: error instanceof Blocked ? error.message : 'Launch failed; inspect private logs and cleanup.'
	};
	await writeJSON(path.join(session, 'session.json'), state);
	await cleanup().catch(() => undefined);
	process.exitCode = 2;
}
