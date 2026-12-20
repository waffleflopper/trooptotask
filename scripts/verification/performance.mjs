import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Blocked, sleep } from './core.mjs';
import { redactLinkTokens } from './outbound-controls.mjs';

const fail = (code, message) => {
	throw new Blocked(code, message);
};

// Page functions are serialized into the browser, so each is self-contained.
const settled = (root) =>
	!!root &&
	![...root.querySelectorAll('[aria-busy="true"], [data-slot="skeleton"], [data-needs-you-pending]')].some(
		(node) => node.getClientRects().length > 0
	) &&
	![...document.querySelectorAll('[role="status"]')].some((node) =>
		/^\s*Loading/i.test(node.getAttribute('aria-label') || node.textContent || '')
	);
const dashboardUsable = (page) => {
	const main = document.querySelector('main');
	return !!main && /·\s*\d+\s+PERSONNEL/i.test(main.textContent ?? '') && page.settled(main);
};
const SCENARIOS = Object.freeze({
	dashboard: {
		start: 'Open the Organization Dashboard as a new document from about:blank',
		navigate: '',
		usable: dashboardUsable,
		usableMeans: 'the Dashboard eyebrow shows the Personnel count and no band shows a skeleton or is busy or loading',
		readiness: 'Quick add Status opens a loaded Add status person picker',
		readyDialog: 'Add status',
		target: () => [...document.querySelectorAll('main button')].find((node) => node.textContent.trim() === 'Status')
	},
	'calendar-month': {
		start: 'From a fresh Calendar load on the current month, choose Previous month',
		setup: '/calendar',
		clearCookies: ['ttt-calendar-anchor-date'],
		// A phone opens Calendar in Agenda. The chosen view is saved, so only the discarded warm-up switches it.
		setupReady: (page) => {
			const main = document.querySelector('main');
			const month = [...(main?.querySelectorAll('[data-slot="toggle-group-item"]') ?? [])].find(
				(node) => node.textContent.trim() === 'Month'
			);
			if (month?.dataset.state !== 'on') {
				month?.click();
				return false;
			}
			return !!main.querySelector('.personnel-row [data-slot="calendar-day-cell"]') && page.settled(main);
		},
		prepare: () => {
			const months = Array.from({ length: 12 }, (_, index) =>
				new Date(2000, index, 1).toLocaleString('en-US', { month: 'long' })
			);
			const title = [...document.querySelectorAll('main button[aria-haspopup="dialog"]')]
				.map((node) => node.textContent.trim())
				.find((text) => /^[A-Z][a-z]+ \d{4}$/.test(text));
			const [name, year] = title?.split(' ') ?? [];
			const month = months.indexOf(name);
			if (month < 0) return null;
			const previous = new Date(Number(year), month - 1, 1);
			return {
				target: `${months[previous.getMonth()]} ${previous.getFullYear()}`,
				days: new Date(previous.getFullYear(), previous.getMonth() + 1, 0).getDate()
			};
		},
		trigger: () =>
			[...document.querySelectorAll('main button')].find(
				(node) => (node.getAttribute('aria-label') ?? node.textContent.trim()) === 'Previous month'
			),
		usable: (page) => {
			const main = document.querySelector('main');
			const title = [...(main?.querySelectorAll('button[aria-haspopup="dialog"]') ?? [])].some(
				(node) => node.textContent.trim() === page.context.target
			);
			const rows = main?.querySelectorAll('.personnel-row').length ?? 0;
			const cells = main?.querySelectorAll('.personnel-row [data-slot="calendar-day-cell"]').length ?? 0;
			return title && rows > 0 && cells === rows * page.context.days && page.settled(main);
		},
		usableMeans:
			'the title names the previous month, every rendered Person row has that month of day cells, and no range read is loading',
		readiness: "A Person's day cell opens a loaded Set Personnel Status dialog",
		readyDialog: 'Set Personnel Status',
		target: () => document.querySelector('main .personnel-row [data-slot="calendar-day-cell"]')
	},
	'training-matrix': {
		start: 'From a settled Dashboard, choose Training in the sidebar, or in the tab bar on a phone',
		setup: '',
		setupReady: dashboardUsable,
		// The owner's setup prompt covers the page, so it is closed before the timed tap. A baseline built without the
		// phone tab bar keeps the link in a drawer, which is opened first.
		prepare: async () => {
			const link = () =>
				[...document.querySelectorAll('a[href]')].find(
					(node) => node.textContent.trim() === 'Training' && new URL(node.href).pathname.endsWith('/training')
				);
			const prompt = () => document.querySelector('[data-setup-prompt]');
			const frame = () => new Promise(requestAnimationFrame);
			prompt()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
			for (let waited = 0; waited < 300 && prompt(); waited++) await frame();
			if (prompt()) return null;
			if (link()) return {};
			document.querySelector('[data-slot="sidebar-trigger"]')?.click();
			let restedAt = null;
			for (let waited = 0; waited < 120; waited++) {
				await frame();
				const left = link()?.getBoundingClientRect().left;
				if (left >= 0 && left === restedAt) return {};
				restedAt = left;
			}
			return null;
		},
		trigger: () =>
			[...document.querySelectorAll('a[href]')].find(
				(node) => node.textContent.trim() === 'Training' && new URL(node.href).pathname.endsWith('/training')
			),
		usable: (page) => {
			const main = document.querySelector('main');
			return (
				location.pathname.endsWith('/training') &&
				!!main?.querySelector('[aria-label="Training matrix viewport"] [data-person-opener]') &&
				page.settled(main)
			);
		},
		usableMeans: 'the Training matrix shows Person rows and no region shows a skeleton or is busy or loading',
		readiness: "A Person's name opens their loaded Training record sheet",
		readyDialog: 'Training record ·',
		target: () => document.querySelector('main [data-person-opener]')
	}
});

function probe(config) {
	const failure =
		/could(?:n't|n’t| not) (?:be )?(?:load|loaded|refresh|refreshed|open)\b|Unable to (?:load|open)|Additional calendar data is temporarily unavailable|Something went wrong|Too many requests|Access Restricted/i;
	const dialogs = () => document.querySelectorAll('[role="dialog"]').length;
	const readyDialog = () =>
		[...document.querySelectorAll('[role="dialog"]')].some(
			(dialog) => (dialog.textContent ?? '').includes(config.readyDialog) && config.settled(dialog)
		);
	const state = {
		startAt: config.startAt,
		usableAt: null,
		readyAt: null,
		failure: null,
		dialogs: 0,
		clicks: [],
		longTasks: []
	};
	const page = { settled: config.settled, context: config.context };
	window.__t2tPerf = state;
	try {
		new PerformanceObserver((list) => {
			for (const entry of list.getEntries()) state.longTasks.push([entry.startTime, entry.duration]);
		}).observe({ type: 'longtask', buffered: true });
	} catch {
		state.longTasks = null;
	}
	document.addEventListener(
		'pointerdown',
		(event) => {
			if (state.startAt === null) state.startAt = event.timeStamp;
			else if (state.usableAt !== null) state.clicks.push(event.timeStamp);
		},
		true
	);
	const frame = () => {
		if (state.startAt !== null && state.failure === null) {
			const now = performance.now();
			const shown = document.querySelectorAll('main, [role="alert"], [role="dialog"], [data-sonner-toast]');
			if ([...shown].some((node) => failure.test(node.textContent ?? ''))) state.failure = 'error-state';
			else if (state.usableAt === null) {
				if (config.usable(page)) {
					state.usableAt = now;
					state.dialogs = dialogs();
				}
			} else if (state.clicks.length && readyDialog()) state.readyAt = now;
		}
		if (state.readyAt === null && state.failure === null) requestAnimationFrame(frame);
	};
	requestAnimationFrame(frame);
}

const pageCall = (fn, context = null) => `(${fn})({ settled: ${settled}, context: ${JSON.stringify(context)} })`;
const probeSource = (scenario, startAt, context) =>
	`(${probe})({ startAt: ${startAt}, context: ${JSON.stringify(context)}, settled: ${settled}, usable: ${scenario.usable}, readyDialog: ${JSON.stringify(scenario.readyDialog)} })`;

export function performanceArguments(input) {
	const args = [...input];
	const [scenario] = args.splice(0, 1);
	if (!Object.hasOwn(SCENARIOS, scenario ?? ''))
		fail('ARGUMENTS', `Name a scenario: ${Object.keys(SCENARIOS).join(', ')}.`);
	const options = {
		scenario,
		samples: 5,
		baseline: null,
		actor: 'orgOwner',
		cache: 'warm',
		viewport: { width: 1280, height: 800 },
		timeout: 20000,
		delay: null,
		trace: false
	};
	const integer = (value, min, max, flag) => {
		const number = Number(value);
		if (!Number.isInteger(number) || number < min || number > max)
			fail('ARGUMENTS', `${flag} takes a whole number from ${min} to ${max}.`);
		return number;
	};
	while (args.length) {
		const flag = args.shift();
		if (flag === '--trace') {
			options.trace = true;
			continue;
		}
		const value = args.shift();
		if (value === undefined || value.startsWith('--')) fail('ARGUMENTS', `${flag} needs a value.`);
		if (flag === '--samples') options.samples = integer(value, 1, 30, flag);
		else if (flag === '--timeout') options.timeout = integer(value, 1000, 120000, flag);
		else if (flag === '--actor') {
			if (!/^[A-Za-z]{1,40}$/.test(value)) fail('ARGUMENTS', '--actor names a fixture actor.');
			options.actor = value;
		} else if (flag === '--cache') {
			if (!['warm', 'cold'].includes(value)) fail('ARGUMENTS', '--cache is warm or cold.');
			options.cache = value;
		} else if (flag === '--baseline') {
			if (!/^[\w./~^@{}-]{1,100}$/.test(value) || value.startsWith('-'))
				fail('ARGUMENTS', '--baseline names a local git revision.');
			options.baseline = value;
		} else if (flag === '--viewport') {
			const match = value.match(/^(\d{3,4})x(\d{3,4})$/);
			if (!match) fail('ARGUMENTS', '--viewport is WIDTHxHEIGHT, for example 1280x800.');
			options.viewport = { width: integer(match[1], 320, 3840, flag), height: integer(match[2], 320, 2160, flag) };
		} else if (flag === '--delay') {
			const match = value.match(/^([\w./-]{1,80})=(\d{1,5})$/);
			if (!match) fail('ARGUMENTS', '--delay is URL_PART=MS, for example calendar-range=1500.');
			options.delay = { match: match[1], ms: integer(match[2], 1, 60000, flag) };
		} else fail('ARGUMENTS', `Unknown performance option ${flag}.`);
	}
	return options;
}

const UUID_TEXT = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

export function redactAddress(address, origins) {
	const url = new URL(address);
	const owner = origins.app.includes(url.origin) ? '' : url.origin === origins.provider ? 'provider:' : 'external:';
	return (owner + redactLinkTokens(url.pathname + url.search))
		.replace(UUID_TEXT, ':id')
		.replace(/[^/?&=#]+(?:@|%40)[^/?&=#]+/g, '[email]');
}

function requestKey(method, address, body) {
	return createHash('sha256')
		.update(`${method} ${address}\n${body ?? ''}`)
		.digest('hex')
		.slice(0, 12);
}

function repeatKind(earlier, item) {
	if (!earlier.length) return null;
	if (earlier.some((previous) => previous.endMs === null || previous.endMs > item.startMs)) return 'concurrent';
	const latest = earlier.reduce((last, previous) => (previous.endMs >= last.endMs ? previous : last));
	return latest.failed ? 'retry' : 'sequential';
}

export function classifyRepeats(items) {
	const seen = new Map();
	const counts = { retry: 0, concurrent: 0, sequential: 0 };
	const ordered = [...items].sort((a, b) => a.startMs - b.startMs);
	for (const item of ordered) {
		const earlier = seen.get(item.key) ?? [];
		item.repeat = repeatKind(earlier, item);
		if (item.repeat) counts[item.repeat]++;
		seen.set(item.key, [...earlier, item]);
	}
	return { items: ordered, counts };
}

export function distribution(values) {
	const sorted = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
	if (!sorted.length) return null;
	const at = (q) => {
		const position = (sorted.length - 1) * q;
		const low = Math.floor(position);
		const high = Math.ceil(position);
		return Math.round(sorted[low] + (sorted[high] - sorted[low]) * (position - low));
	};
	return { n: sorted.length, median: at(0.5), p25: at(0.25), p75: at(0.75), min: sorted[0], max: sorted.at(-1) };
}

export function compareDistributions(baseline, candidate) {
	if (!baseline || !candidate) return null;
	const overlap = candidate.p25 <= baseline.p75 && baseline.p25 <= candidate.p75;
	return {
		medianDeltaMs: candidate.median - baseline.median,
		medianRatio: baseline.median ? Math.round((candidate.median / baseline.median) * 100) / 100 : null,
		reading: overlap
			? 'no clear difference (interquartile ranges overlap)'
			: candidate.median < baseline.median
				? 'candidate faster (interquartile ranges separate)'
				: 'candidate slower (interquartile ranges separate)'
	};
}

export function abbaOrder(arms, rounds) {
	return Array.from({ length: rounds }, (_, round) => (round % 2 ? [...arms].reverse() : arms)).flat();
}

function networkRecorder(session, origins, delay) {
	const requests = new Map();
	let redirects = 0;
	const add = (event) =>
		requests.set(event.requestId, {
			url: event.request.url,
			method: event.request.method,
			type: event.type ?? 'Other',
			initiator: event.initiator?.type ?? 'other',
			wall: event.wallTime * 1000,
			ts: event.timestamp,
			key: requestKey(event.request.method, event.request.url, event.request.postData),
			status: null,
			end: null,
			bytes: 0,
			cached: false,
			failed: null,
			retryAfter: null
		});
	session.on('Network.requestWillBeSent', (event) => {
		if (/^(?:data|blob):/.test(event.request.url)) return;
		const previous = requests.get(event.requestId);
		if (previous && event.redirectResponse) {
			requests.set(`${event.requestId}:redirect:${++redirects}`, {
				...previous,
				status: event.redirectResponse.status,
				end: event.timestamp
			});
		}
		add(event);
	});
	session.on('Network.responseReceived', (event) => {
		const request = requests.get(event.requestId);
		if (!request) return;
		const headers = Object.fromEntries(
			Object.entries(event.response.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value])
		);
		request.status = event.response.status;
		request.retryAfter = headers['retry-after'] ?? null;
		request.cached ||= !!(event.response.fromDiskCache || event.response.fromPrefetchCache);
	});
	session.on('Network.requestServedFromCache', (event) => {
		const request = requests.get(event.requestId);
		if (request) request.cached = true;
	});
	session.on('Network.loadingFinished', (event) => {
		const request = requests.get(event.requestId);
		if (!request) return;
		request.end = event.timestamp;
		request.bytes = event.encodedDataLength;
	});
	session.on('Network.loadingFailed', (event) => {
		const request = requests.get(event.requestId);
		if (!request) return;
		request.end = event.timestamp;
		request.failed = event.canceled ? 'canceled' : event.errorText;
	});
	return {
		reset: () => requests.clear(),
		async waitForIdle(ms = 300, max = 5000) {
			const deadline = Date.now() + max;
			let calmSince = Date.now();
			while (Date.now() < deadline) {
				if ([...requests.values()].some((request) => request.end === null)) calmSince = Date.now();
				else if (Date.now() - calmSince >= ms) return;
				await sleep(50);
			}
		},
		rateLimit: () => {
			const limited = [...requests.values()].find((request) => request.status === 429);
			return limited ? Math.min(Math.max(Number(limited.retryAfter) || 60, 1), 61) : null;
		},
		collect(startWall, readyWall) {
			const inWindow = [...requests.values()].filter((request) => request.wall >= startWall - 50);
			const items = inWindow
				.filter((request) => request.wall <= readyWall)
				.map((request) => ({
					startMs: Math.round(request.wall - startWall),
					endMs: request.end === null ? null : Math.round(request.wall - startWall + (request.end - request.ts) * 1000),
					method: request.method,
					path: redactAddress(request.url, origins),
					type: request.type,
					initiator: request.initiator,
					status: request.status,
					bytes: request.cached ? 0 : request.bytes,
					cached: request.cached,
					failed:
						request.failed ?? (request.status !== null && request.status >= 400 ? `HTTP ${request.status}` : null),
					delayed: !!delay && request.url.includes(delay.match),
					key: request.key
				}));
			return { ...classifyRepeats(items), afterReady: inWindow.length - items.length };
		}
	};
}

const metricNames = {
	TaskDuration: 'taskMs',
	ScriptDuration: 'scriptMs',
	LayoutDuration: 'layoutMs',
	RecalcStyleDuration: 'styleMs'
};
async function mainThreadMetrics(session) {
	const { metrics } = await session.send('Performance.getMetrics');
	return Object.fromEntries(
		metrics
			.filter((metric) => metricNames[metric.name])
			.map((metric) => [metricNames[metric.name], metric.value * 1000])
	);
}
function metricDelta(before, after) {
	const rendererRestarted = after.taskMs < before.taskMs;
	return Object.fromEntries(
		Object.entries(after).map(([name, value]) => [name, Math.round(rendererRestarted ? value : value - before[name])])
	);
}

async function waitFor(page, source, timeout) {
	try {
		await page.waitForFunction(source, { polling: 'raf', timeout });
		return true;
	} catch {
		return false;
	}
}

async function measure({ page, cdp, network, arm, scenario, options, orgPath }) {
	const timeout = options.timeout;
	if (scenario.navigate !== undefined) {
		await page.goto('about:blank');
	} else {
		if (scenario.clearCookies)
			await page.deleteCookie(...scenario.clearCookies.map((name) => ({ name, url: arm.origin })));
		network.reset();
		await page.goto(`${arm.origin}${orgPath}${scenario.setup}`, { waitUntil: 'domcontentloaded', timeout });
		const ready = await waitFor(page, pageCall(scenario.setupReady), timeout);
		const retryAfter = network.rateLimit();
		if (retryAfter) return { failure: 'rate-limited', retryAfter };
		if (!ready) return { failure: 'setup', detail: `setup at ${scenario.setup || '/'} did not settle` };
		await network.waitForIdle();
	}
	const context = scenario.prepare ? await page.evaluate(pageCall(scenario.prepare)) : null;
	if (scenario.prepare && !context) return { failure: 'setup', detail: 'setup state could not be read' };
	const before = await mainThreadMetrics(cdp);
	network.reset();
	const deadline = Date.now() + timeout;
	const remaining = () => Math.max(deadline - Date.now(), 1);
	let script;
	if (scenario.navigate !== undefined) {
		script = await page.evaluateOnNewDocument(probeSource(scenario, 0, context));
		await page
			.goto(`${arm.origin}${orgPath}${scenario.navigate}`, { waitUntil: 'domcontentloaded', timeout })
			.catch(() => undefined);
	} else {
		await page.evaluate(probeSource(scenario, null, context));
		const trigger = (await page.evaluateHandle(pageCall(scenario.trigger))).asElement();
		if (!trigger) return { failure: 'setup', detail: 'start control is missing' };
		await trigger.click();
	}
	if (script) await page.removeScriptToEvaluateOnNewDocument(script.identifier);
	await waitFor(
		page,
		'!!window.__t2tPerf && (window.__t2tPerf.usableAt !== null || window.__t2tPerf.failure !== null)',
		remaining()
	);
	const settledOrFailed = 'window.__t2tPerf.readyAt !== null || window.__t2tPerf.failure !== null';
	const dialogOpened = 'document.querySelectorAll(\'[role="dialog"]\').length > window.__t2tPerf.dialogs';
	let attempts = 0;
	let missing = false;
	const probed = () => page.evaluate('window.__t2tPerf ?? null');
	let state = await probed();
	while (state?.usableAt !== null && state?.failure === null && Date.now() < deadline) {
		const target = (await page.evaluateHandle(pageCall(scenario.target))).asElement();
		missing = !target;
		if (target) {
			attempts++;
			await target.click().catch(() => undefined);
		}
		if (await waitFor(page, settledOrFailed, Math.min(500, remaining()))) break;
		if (await page.evaluate(dialogOpened)) {
			await waitFor(page, settledOrFailed, remaining());
			break;
		}
		if (missing) await sleep(100);
	}
	state = await probed();
	const after = await mainThreadMetrics(cdp);
	const timeOrigin = await page.evaluate('performance.timeOrigin');
	if (state?.readyAt !== null && state?.readyAt !== undefined) {
		await page.keyboard.press('Escape');
		await waitFor(page, 'document.querySelectorAll(\'[role="dialog"]\').length <= window.__t2tPerf.dialogs', 3000);
	}
	await network.waitForIdle();
	const startWall = timeOrigin + (state?.startAt ?? 0);
	const readyWall = timeOrigin + (state?.readyAt ?? state?.usableAt ?? (await page.evaluate('performance.now()')));
	const requests = network.collect(startWall, Math.max(readyWall, startWall));
	const retryAfter = network.rateLimit();
	if (retryAfter) return { failure: 'rate-limited', retryAfter };
	const reads = await arm.serverReads(startWall, readyWall);
	const measured = (time) => time >= state.startAt && time <= (state.readyAt ?? state.usableAt ?? Infinity);
	const longTasks = state?.longTasks?.filter(([start]) => measured(start)) ?? null;
	const late = (time) => time === null || time - state.startAt > timeout;
	const failure = !state
		? 'probe-missing'
		: state.failure
			? 'error-state'
			: late(state.usableAt)
				? 'usable-timeout'
				: late(state.readyAt)
					? missing
						? 'readiness-missing'
						: 'ready-timeout'
					: null;
	return {
		failure,
		usableMs: state?.usableAt === null || !state ? null : Math.round(state.usableAt - state.startAt),
		readyMs: state?.readyAt === null || !state ? null : Math.round(state.readyAt - state.startAt),
		interaction: state?.clicks.length
			? {
					attempts,
					reactionMs: Math.round(state.clicks[0] - state.usableAt),
					responseMs: state.readyAt === null ? null : Math.round(state.readyAt - state.clicks.at(-1))
				}
			: { attempts },
		longTasks: longTasks && {
			count: longTasks.length,
			totalMs: Math.round(longTasks.reduce((sum, [, duration]) => sum + duration, 0)),
			blockingMs: Math.round(longTasks.reduce((sum, [, duration]) => sum + Math.max(0, duration - 50), 0))
		},
		mainThread: metricDelta(before, after),
		requests: {
			count: requests.items.length,
			bytes: requests.items.reduce((sum, item) => sum + item.bytes, 0),
			cached: requests.items.filter((item) => item.cached).length,
			failed: requests.items.filter((item) => item.failed).length,
			afterReady: requests.afterReady,
			repeats: requests.counts,
			list: requests.items
		},
		serverReads: reads && {
			count: reads.items.length,
			repeats: reads.counts,
			list: reads.items
		}
	};
}

async function dataVolume(provider, orgId) {
	const count = async (table) => {
		const response = await fetch(`${provider.API_URL}/rest/v1/${table}?select=id&organization_id=eq.${orgId}`, {
			method: 'HEAD',
			headers: {
				apikey: provider.SERVICE_ROLE_KEY,
				Authorization: `Bearer ${provider.SERVICE_ROLE_KEY}`,
				Prefer: 'count=exact',
				Range: '0-0'
			}
		}).catch(() => null);
		if (!response) return null;
		const total = Number(response.headers.get('content-range')?.split('/')[1]);
		return response.ok && Number.isInteger(total) ? total : null;
	};
	const tables = ['personnel', 'availability_entries', 'daily_assignments', 'personnel_trainings'];
	return Object.fromEntries(await Promise.all(tables.map(async (table) => [table, await count(table)])));
}

function serverReadsFor(arm) {
	return async (startWall, readyWall) => {
		const answer = await arm.serverSource('reads', { since: Math.floor(startWall) }).catch(() => null);
		if (answer?.status !== 'PASS' || !Array.isArray(answer.reads)) return null;
		return classifyRepeats(
			answer.reads
				.filter((read) => read.start <= readyWall)
				.map((read, index) => ({
					startMs: Math.round(read.start - startWall),
					endMs: read.end === null ? null : Math.round(read.end - startWall),
					method: read.method,
					path: read.path,
					within: read.within,
					status: read.status,
					failed: read.failed ?? (read.status >= 400 ? `HTTP ${read.status}` : null),
					key: read.request === null ? `unattributed ${index}` : `${read.request} ${read.key}`
				}))
		);
	};
}

function armSummary(arm, samples) {
	const measured = samples.filter((sample) => sample.arm === arm.name && sample.kind === 'measured');
	const ok = measured.filter((sample) => !sample.failure);
	const median = (pick) =>
		distribution(ok.map(pick).filter((value) => value !== null && value !== undefined))?.median ?? null;
	const repeats = new Map();
	for (const sample of ok)
		for (const [source, list] of [
			['browser', sample.requests.list],
			['server', sample.serverReads?.list ?? []]
		])
			for (const item of list.filter((entry) => entry.repeat)) {
				const id = `${source} ${item.repeat} ${item.method} ${item.path} ${item.within ?? ''}`;
				const entry = repeats.get(id) ?? {
					source,
					kind: item.repeat,
					method: item.method,
					path: item.path,
					...(item.within ? { within: item.within } : {}),
					samples: new Set()
				};
				entry.samples.add(sample.index);
				repeats.set(id, entry);
			}
	return {
		arm: arm.name,
		revision: arm.revision,
		...(arm.ref ? { ref: arm.ref } : { candidateDigest: arm.candidate }),
		samples: measured.length,
		succeeded: ok.length,
		failed: measured.length - ok.length,
		samplesWithServerReads: ok.filter((sample) => sample.serverReads).length,
		usableMs: distribution(ok.map((sample) => sample.usableMs)),
		readyMs: distribution(ok.map((sample) => sample.readyMs)),
		medians: {
			requests: median((sample) => sample.requests.count),
			networkRequests: median((sample) => sample.requests.count - sample.requests.cached),
			transferredBytes: median((sample) => sample.requests.bytes),
			serverReads: median((sample) => sample.serverReads?.count),
			scriptMs: median((sample) => sample.mainThread.scriptMs),
			taskMs: median((sample) => sample.mainThread.taskMs),
			blockingMs: median((sample) => sample.longTasks?.blockingMs),
			reactionMs: median((sample) => sample.interaction.reactionMs)
		},
		repeatedReads: [...repeats.values()].map((entry) => ({ ...entry, samples: entry.samples.size }))
	};
}

export async function runPerformance({
	state,
	session,
	call,
	fixture,
	provider,
	arms,
	options,
	warnings = [],
	sessionPage,
	evidenceDirectory,
	inspectOwnership = async (...args) => (await import('./print-capture.mjs')).ownedPrintEndpoint(...args),
	connect = async (connectOptions) =>
		(await import('../../node_modules/chrome-devtools-mcp/build/src/third_party/index.js')).puppeteer.connect(
			connectOptions
		)
}) {
	const scenario = SCENARIOS[options.scenario];
	const actor = fixture.actors[options.actor];
	if (!actor || (actor.organization ?? 'orgA') !== 'orgA')
		fail('ARGUMENTS', `--actor names an Organization A fixture actor, such as orgOwner.`);
	const orgId = fixture.ids.orgA;
	const orgPath = `/org/${orgId}`;
	const signedIn = await sessionPage({
		email: actor.email,
		password: actor.password,
		destination: orgPath,
		isolatedContext: `performance-${options.actor}-${Date.now()}`
	});
	const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '');
	const runDirectory = path.join(evidenceDirectory, 'performance', `${stamp}-${options.scenario}`);
	const samples = [];
	const attempts = [];
	let browser = null;
	try {
		if (signedIn.path !== orgPath)
			fail('PERFORMANCE_ACTOR', 'This actor needs a two-factor step; choose another actor.');
		const listed = (await call('list_pages', {})).structuredContent?.pages ?? [];
		const url = listed.find((entry) => entry.id === signedIn.pageId)?.url;
		browser = await connect({ browserWSEndpoint: await inspectOwnership(state, session), defaultViewport: null });
		const matches = (await browser.pages()).filter((candidate) => candidate.url() === url);
		if (!url || matches.length !== 1) fail('PERFORMANCE_PAGE', 'The signed-in page could not be identified.');
		const page = matches[0];
		await page.setViewport(options.viewport);
		const signedInStorage = await page.evaluate(() => Object.entries(localStorage));
		for (const arm of arms.filter((entry) => entry.origin !== new URL(page.url()).origin)) {
			await page.goto(`${arm.origin}/favicon.svg`);
			await page.evaluate((entries) => {
				for (const [key, value] of entries) localStorage.setItem(key, value);
			}, signedInStorage);
		}
		const cdp = await page.createCDPSession();
		await cdp.send('Network.enable');
		await cdp.send('Performance.enable');
		await cdp.send('Network.setCacheDisabled', { cacheDisabled: options.cache === 'cold' });
		if (options.delay) {
			await cdp.send('Fetch.enable', {
				patterns: [{ urlPattern: `*${options.delay.match}*`, requestStage: 'Request' }]
			});
			cdp.on('Fetch.requestPaused', ({ requestId }) => {
				setTimeout(() => cdp.send('Fetch.continueRequest', { requestId }).catch(() => undefined), options.delay.ms);
			});
		}
		const origins = { app: arms.map((arm) => arm.origin), provider: new URL(provider.API_URL).origin };
		const network = networkRecorder(cdp, origins, options.delay);
		for (const arm of arms) arm.serverReads = serverReadsFor(arm);
		await fs.mkdir(runDirectory, { recursive: true, mode: 0o700 });
		const run = async (arm, kind, index) => {
			for (let attempt = 1; attempt <= 3; attempt++) {
				const traceFile = kind === 'traced' ? path.join(runDirectory, `trace-${arm.name}.json`) : null;
				if (traceFile) await page.tracing.start({ path: traceFile });
				let result;
				try {
					result = await measure({ page, cdp, network, arm, scenario, options, orgPath });
				} finally {
					if (traceFile) {
						await page.tracing.stop().catch(() => undefined);
						await fs.chmod(traceFile, 0o600).catch(() => undefined);
					}
				}
				if (result.failure === 'rate-limited' || result.failure === 'setup') {
					attempts.push({ arm: arm.name, kind, index, attempt, reason: result.failure, detail: result.detail });
					if (attempt < 3) await sleep((result.retryAfter ?? 5) * 1000 + 250);
					continue;
				}
				samples.push({ arm: arm.name, kind, index, ...result, ...(traceFile ? { trace: traceFile } : {}) });
				return;
			}
			samples.push({ arm: arm.name, kind, index, failure: 'attempts-exhausted' });
		};
		for (const arm of arms) await run(arm, 'warmup', 0);
		const counters = new Map();
		for (const arm of abbaOrder(arms, options.samples)) {
			const index = (counters.get(arm) ?? 0) + 1;
			counters.set(arm, index);
			await run(arm, 'measured', index);
		}
		if (options.trace) for (const arm of arms) await run(arm, 'traced', 0);
		const browserTimeZone = await page.evaluate('Intl.DateTimeFormat().resolvedOptions().timeZone');
		const summaries = arms.map((arm) => armSummary(arm, samples));
		const failures = [
			...attempts,
			...samples
				.filter((sample) => sample.failure)
				.map(({ arm, kind, index, failure }) => ({ arm, kind, index, reason: failure }))
		];
		const measuredFailure = samples.some((sample) => sample.kind === 'measured' && sample.failure);
		const [baseline, candidate] = summaries.length === 2 ? summaries : [];
		const summary = {
			status: measuredFailure || summaries.some((entry) => !entry.succeeded) ? 'INCONCLUSIVE' : 'PASS',
			advisory: 'Timings are local observations, not a gate. Compare arms only from the same run.',
			scenario: {
				name: options.scenario,
				start: scenario.start,
				usable: scenario.usableMeans,
				readiness: scenario.readiness
			},
			conditions: {
				actor: options.actor,
				organization: 'Verification Organization A',
				dataVolume: await dataVolume(provider, orgId),
				viewport: options.viewport,
				browserTimeZone,
				appTimeZone: 'UTC',
				cache:
					options.cache === 'warm'
						? 'warm (HTTP cache kept after one discarded warm-up per arm)'
						: 'cold (HTTP cache disabled)',
				browser: state.browser?.version,
				delay: options.delay,
				timeoutMs: options.timeout,
				order: arms.length === 2 ? 'ABBA interleaved' : 'repeated'
			},
			arms: summaries,
			comparison: candidate && {
				usableMs: compareDistributions(baseline.usableMs, candidate.usableMs),
				readyMs: compareDistributions(baseline.readyMs, candidate.readyMs)
			},
			failures,
			warnings,
			evidence: { summary: path.join(runDirectory, 'summary.json'), samples: path.join(runDirectory, 'samples.json') }
		};
		await fs.writeFile(summary.evidence.samples, `${JSON.stringify(samples, null, 2)}\n`, { mode: 0o600 });
		await fs.writeFile(summary.evidence.summary, `${JSON.stringify(summary, null, 2)}\n`, { mode: 0o600 });
		return summary;
	} finally {
		if (browser) await Promise.resolve(browser.disconnect()).catch(() => undefined);
		await call('close_page', { pageId: signedIn.pageId }).catch(() => undefined);
	}
}
