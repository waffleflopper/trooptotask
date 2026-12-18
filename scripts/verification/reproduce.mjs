import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
	CLIENT_REPORT_KINDS,
	CODE_SHAPE,
	ERROR_KINDS,
	MAX_CODE_LENGTH
} from '../../src/features/error-reporting/failureCapture.ts';
import { repository } from './core.mjs';
import { plan } from './plan.mjs';

const KEYS = ['origin', 'kind', 'route', 'method', 'code', 'expected', 'steps'];
const REQUIRED = ['origin', 'kind', 'route', 'expected', 'steps'];
const ORIGINS = ['server', 'client_reported'];
const SERVER_KINDS = ['server_response', 'server_exception'];
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'];
const MAX_FILE = 20000;
const MAX_TEXT = 300;
const MAX_STEPS = 20;

const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const LINK = /\bhttps?:\/\//i;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const TOKEN_RUN = /[A-Za-z0-9_+/=-]{24,}/g;
const hasControlCharacter = (text) => [...text].some((character) => character < ' ' || character === '\x7f');
const SEGMENT = /^(?:[a-z0-9_.-]+|\[[A-Za-z_]\w*\]|\[\[[A-Za-z_]\w*\]\]|\[\.\.\.[A-Za-z_]\w*\]|\([a-z0-9_-]+\))$/;

const opaqueRun = (text) => [...text.matchAll(TOKEN_RUN)].some(([run]) => /[A-Za-z]/.test(run) && /\d/.test(run));

function sensitivity(text) {
	if (EMAIL.test(text)) return 'contains an email address';
	if (LINK.test(text)) return 'contains a link';
	if (UUID.test(text)) return 'contains a UUID';
	if (opaqueRun(text)) return 'contains a long opaque token';
	return null;
}

function routeProblem(route) {
	if (route === '/') return null;
	if (!route.startsWith('/') || route.endsWith('/') || route.length > MAX_TEXT) return 'is not a route template';
	for (const segment of route.slice(1).split('/')) {
		if (!SEGMENT.test(segment) || /^\.+$/.test(segment)) return 'is not a route template';
		if (/^\d+$/.test(segment) || UUID.test(segment) || opaqueRun(segment)) return 'holds a concrete identifier';
	}
	return null;
}

const blocked = (code, message, extra = {}) => ({ status: 'BLOCKED', code, message, ...extra });

function validate(input) {
	const problems = [];
	const flag = (field, reason, code) => problems.push({ field, reason, code });
	const keyName = (key) => (/^[A-Za-z][\w-]{0,30}$/.test(key) && !opaqueRun(key) ? key : '(unprintable key)');
	const extra = Object.keys(input).filter((key) => !KEYS.includes(key));
	for (const key of extra) flag(keyName(key), 'is not a report field', 'UNSAFE_REPORT');

	const missing = [...REQUIRED, ...(input.origin === 'server' ? ['method'] : [])].filter((key) => {
		const value = input[key];
		return value === undefined || value === null || (Array.isArray(value) && !value.length) || value === '';
	});
	const given = (key) => !missing.includes(key);
	const text = (value, field) => {
		if (typeof value !== 'string') return void flag(field, 'must be a string', 'INVALID_REPORT');
		const trimmed = value.trim();
		if (!trimmed) return void flag(field, 'is empty', 'INVALID_REPORT');
		if (trimmed.length > MAX_TEXT) return void flag(field, `is longer than ${MAX_TEXT} characters`, 'INVALID_REPORT');
		if (hasControlCharacter(trimmed))
			return void flag(field, 'contains a line break or control character', 'UNSAFE_REPORT');
		const reason = sensitivity(trimmed);
		return reason ? void flag(field, reason, 'UNSAFE_REPORT') : trimmed;
	};

	if (given('origin') && !ORIGINS.includes(input.origin))
		flag('origin', `must be one of ${ORIGINS.join(', ')}`, 'INVALID_REPORT');
	if (given('kind')) {
		const allowed =
			input.origin === 'server' ? SERVER_KINDS : input.origin === 'client_reported' ? CLIENT_REPORT_KINDS : ERROR_KINDS;
		if (!allowed.includes(input.kind))
			flag(
				'kind',
				`must be one of ${allowed.join(', ')}${ORIGINS.includes(input.origin) ? ` for origin ${input.origin}` : ''}`,
				'INVALID_REPORT'
			);
	}
	if (given('route')) {
		const reason = typeof input.route === 'string' ? routeProblem(input.route.trim()) : 'must be a string';
		if (reason) flag('route', reason, reason === 'must be a string' ? 'INVALID_REPORT' : 'UNSAFE_REPORT');
	}
	if (input.method != null && !METHODS.includes(input.method))
		flag('method', `must be one of ${METHODS.join(', ')} or null`, 'INVALID_REPORT');
	if (input.code != null) {
		const code = input.code;
		if (typeof code !== 'string' || !CODE_SHAPE.test(code) || code.length > MAX_CODE_LENGTH || opaqueRun(code))
			flag(
				'code',
				`must be a short error code of at most ${MAX_CODE_LENGTH} letters, digits and _ . : -`,
				'UNSAFE_REPORT'
			);
	}
	const expected = given('expected') ? text(input.expected, 'expected') : null;
	let steps = [];
	if (given('steps')) {
		if (!Array.isArray(input.steps)) flag('steps', 'must be a list of strings', 'INVALID_REPORT');
		else if (input.steps.length > MAX_STEPS) flag('steps', `has more than ${MAX_STEPS} steps`, 'INVALID_REPORT');
		else steps = input.steps.map((step, index) => text(step, `steps[${index}]`));
	}

	if (!problems.length && !missing.length)
		return {
			report: {
				origin: input.origin,
				kind: input.kind,
				route: input.route.trim(),
				method: input.method ?? null,
				code: input.code ?? null,
				expected,
				steps
			}
		};
	const code = ['UNSAFE_REPORT', 'INVALID_REPORT'].find((name) => problems.some((problem) => problem.code === name));
	const listed = problems.map(({ field, reason }) => ({ field, reason }));
	if (code)
		return {
			blocked: blocked(
				code,
				code === 'UNSAFE_REPORT'
					? 'The report holds fields or values that must not be recorded. Remove them and send only the documented fields, with synthetic text.'
					: 'The report does not match the input shape. Fix the listed fields.',
				{ problems: listed, ...(missing.length ? { missing } : {}) }
			)
		};
	return {
		blocked: blocked(
			'INSUFFICIENT_REPORT',
			`Add ${missing.join(', ')} to the report: the reproduction needs the origin, kind, route template, the method for a server failure, the behavior a working app shows and at least one synthetic step.`,
			{
				missing,
				problems: listed
			}
		)
	};
}

function routeFiles(route) {
	const directory = path.join(repository, 'src/routes', route);
	try {
		return readdirSync(directory, { withFileTypes: true })
			.filter(
				(entry) => entry.isFile() && /^\+.+\.(ts|js|svelte)$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name)
			)
			.map((entry) => path.posix.join('src/routes', route, entry.name))
			.sort();
	} catch {
		return [];
	}
}

const uncertaintyFor = (recipes) => {
	const names = recipes.map(({ recipe }) => path.posix.basename(recipe));
	const notes = [];
	if (!recipes.length)
		notes.push(
			'No recipe claims this route. Choose a journey by hand from .agents/skills/verify-trooptotask/features/README.md.'
		);
	if (recipes.length > 1)
		notes.push(`${recipes.length} recipes claim this route: ${names.join(', ')}. Choose by the steps.`);
	for (const { recipe, because = [] } of recipes)
		if (because.length && because.every((reason) => reason.includes(' via ')))
			notes.push(
				`${path.posix.basename(recipe)} reaches this route only through imports, not its covers. Confirm its journey exercises it.`
			);
	return notes;
};

const setup = [
	'Save this output under .verification/evidence/verify-trooptotask/<run>/ before driving, so the expectation is recorded first.',
	'Launch an owned worker: npm run --silent verify:app -- launch --worker "$WORKER". Require doctor to return PASS before arming any provider fault or seed.',
	"Read the chosen recipe's Helper controls for a fault or journey that reaches the route, then drive the synthetic steps.",
	'As platformReviewer, read the Errors page before and after, as .agents/skills/verify-trooptotask/features/platform-errors.md describes, and compare it with expectedGroup. Its Helper controls also list the browser-failure probes. A report posted to /api/errors alone does not reproduce the product failure.'
];

function handoff({ report, recipes, checks }) {
	const list = (items) => (items.length ? items : ['None']);
	return [
		`# Reproduction: ${report.method ? `${report.method} ` : ''}${report.route} (${report.kind})`,
		'',
		'## Report',
		`- Origin: ${report.origin}`,
		`- Kind: ${report.kind}`,
		`- Route: ${report.route}`,
		`- Method: ${report.method ?? 'none'}`,
		`- Code: ${report.code ?? 'none'}`,
		'',
		'## Expected behavior',
		report.expected,
		'',
		'## Synthetic steps',
		...report.steps.map((step, index) => `${index + 1}. ${step}`),
		'',
		'## Local reproduction',
		'A report posted to `/api/errors` alone exercises the reporting endpoint, not the product failure.',
		'- Revision: <git revision>',
		'- Worker doctor: <PASS or blocker>',
		'- Observed: <product failure | reporting endpoint only | not reproduced | blocked>',
		'- Errors group: <count and status>',
		'- Evidence paths: <paths under .verification/evidence/>',
		'',
		'## Local fix evidence',
		'Same worker lifetime as the baseline. Compare every group on the route and method under Open and Resolved.',
		'- Fixed revision: <git revision>',
		'- Before: <groups on the route and method, with count and filter>',
		'- Action on the fixed build: <visible result and request status>',
		'- Capture controls: <unrelated server and browser failures and the groups they changed>',
		'- After: <groups on the route and method, with count and filter>',
		'- Verdict: <recurred | no recurrence | inconclusive, with the reason>',
		'',
		'## Post-release status',
		'Unknown. No production data was read.',
		'- Supplied observations: <release window, group counts and filters, comparable activity, or none>',
		'',
		'## Checks',
		...list(checks.map(({ command }) => `- \`${command}\``)),
		'',
		'## Recipes',
		...list(recipes.map(({ recipe }) => `- ${recipe}`)),
		''
	].join('\n');
}

export async function reproduceReport(text) {
	let input;
	try {
		input = JSON.parse(text);
	} catch {
		return blocked('INVALID_REPORT', 'The report is not valid JSON.');
	}
	if (!input || typeof input !== 'object' || Array.isArray(input))
		return blocked('INVALID_REPORT', 'The report must be a JSON object.');
	const { report, blocked: refusal } = validate(input);
	if (refusal) return refusal;

	const files = routeFiles(report.route);
	if (!files.length)
		return blocked(
			'UNKNOWN_ROUTE',
			'No route with this id exists under src/routes. Check the template; no route was guessed.'
		);
	const planned = await plan(files);
	if (planned.status !== 'PASS') return planned;
	const { recipes, checks, manual } = planned;
	const { origin, kind, route, method, code } = report;
	return {
		status: 'PASS',
		report,
		expectedGroup: { origin, kind, route, method, code },
		recipes,
		checks,
		uncertainty: uncertaintyFor(recipes),
		manual,
		setup,
		handoff: handoff({ report, recipes, checks })
	};
}

export async function reproduce(args) {
	if (args.length !== 1)
		return blocked('COMMAND', 'reproduce takes one argument: the path of a sanitized report JSON file.');
	let text;
	try {
		text = readFileSync(args[0], 'utf8');
	} catch {
		return blocked('INVALID_REPORT', 'The report file cannot be read.');
	}
	if (text.length > MAX_FILE) return blocked('INVALID_REPORT', 'The report file is too large for a sanitized report.');
	return reproduceReport(text);
}
