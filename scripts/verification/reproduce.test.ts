import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { reproduce, reproduceReport } from './reproduce.mjs';

const server = {
	origin: 'server',
	kind: 'server_exception',
	route: '/org/[orgId]/api/status-types/order',
	method: 'PUT',
	expected: 'Reordering a status keeps the saved order and shows an error toast.',
	steps: ['Open calendar settings', 'Focus Reorder Verification Leave and press ArrowDown']
};
const run = (report: object) => reproduceReport(JSON.stringify(report));
const unsafe = (extra: object) => run({ ...server, ...extra });

describe('reproducing a sanitized Platform Errors report', () => {
	it('maps a server report to the recipe that claims its route and the required checks', async () => {
		const result = await run(server);
		expect(result.status).toBe('PASS');
		expect(result.expectedGroup).toEqual({
			origin: 'server',
			kind: 'server_exception',
			route: server.route,
			method: 'PUT',
			code: null
		});
		expect(result.recipes.map((recipe: { recipe: string }) => recipe.recipe)).toEqual([
			'.agents/skills/verify-trooptotask/features/calendar-catalogs.md'
		]);
		expect(result.checks.map((check: { command: string }) => check.command)).toEqual(['npm run gate', 'npm run build']);
		expect(result.uncertainty).toEqual([]);
		expect(result.handoff).toContain('# Reproduction: PUT /org/[orgId]/api/status-types/order (server_exception)');
		expect(result.handoff).toContain('Post-release status\nUnknown. No production data was read.');
		expect(result.handoff).toMatch(
			/## Local reproduction[\s\S]*## Local fix evidence[\s\S]*- Verdict: [\s\S]*## Post-release status/
		);
		expect(result.handoff).toContain('exercises the reporting endpoint, not the product failure');
	});

	it('maps a browser-reported failure and names every recipe that claims a shared route', async () => {
		const result = await run({
			origin: 'client_reported',
			kind: 'unconfirmed_write',
			route: '/org/[orgId]/calendar/settings',
			method: 'PUT',
			code: 'ERR_NETWORK',
			expected: 'The save is confirmed or reported.',
			steps: ['Open calendar settings']
		});
		expect(result.status).toBe('PASS');
		expect(result.expectedGroup.origin).toBe('client_reported');
		expect(result.recipes.length).toBeGreaterThan(1);
		expect(result.uncertainty.join(' ')).toContain('recipes claim this route');
	});

	it('blocks a report that lacks steps and says what to add', async () => {
		const result = await run({ ...server, steps: undefined });
		expect(result).toMatchObject({ status: 'BLOCKED', code: 'INSUFFICIENT_REPORT', missing: ['steps'] });
		expect(await run({ ...server, steps: [] })).toMatchObject({ code: 'INSUFFICIENT_REPORT' });
		expect(await run({ ...server, method: undefined })).toMatchObject({
			code: 'INSUFFICIENT_REPORT',
			missing: ['method']
		});
	});

	it('rejects fields outside the input and never echoes their values', async () => {
		const result = await unsafe({
			message: 'Ssn 123-45-6789 for Sergeant Rivera',
			headers: { authorization: 'Bearer sample' },
			rawCapture: 'sample stack'
		});
		expect(result).toMatchObject({ status: 'BLOCKED', code: 'UNSAFE_REPORT' });
		expect(result.problems.map((problem: { field: string }) => problem.field)).toEqual([
			'message',
			'headers',
			'rawCapture'
		]);
		const text = JSON.stringify(result);
		for (const value of ['123-45-6789', 'Rivera', 'Bearer', 'sample stack']) expect(text).not.toContain(value);
	});

	it('rejects identifying text in a step without echoing it', async () => {
		const unsafeSteps = {
			email: 'Email jane.doe@example.mil about it',
			link: 'Open https://example.test/reset?token=zz9 now',
			uuid: 'Open 0b6f3c1e-1d2a-4b5c-8d9e-0123456789ab',
			token: 'Paste eyJhbGciOiJIUzI1NiJ9.abc123def456ghi789jkl012 here'
		};
		for (const [kind, step] of Object.entries(unsafeSteps)) {
			const result = await unsafe({ steps: ['Open calendar settings', step] });
			expect(result, kind).toMatchObject({ status: 'BLOCKED', code: 'UNSAFE_REPORT' });
			expect(result.problems[0].field).toBe('steps[1]');
			expect(JSON.stringify(result)).not.toContain(step.split(' ')[1]);
		}
		expect((await unsafe({ steps: ['Open calendarConfigure and Reorder Verification Leave'] })).status).toBe('PASS');
	});

	it('rejects a concrete route and an unknown one', async () => {
		const concrete = '/org/0b6f3c1e-1d2a-4b5c-8d9e-0123456789ab/calendar';
		const result = await unsafe({ route: concrete });
		expect(result).toMatchObject({ code: 'UNSAFE_REPORT', problems: [{ field: 'route' }] });
		expect(JSON.stringify(result)).not.toContain('0b6f3c1e');
		expect(await unsafe({ route: '/org/[orgId]/no-such-page' })).toMatchObject({ code: 'UNKNOWN_ROUTE' });
	});

	it('reads the report from a file', async () => {
		const directory = mkdtempSync(path.join(tmpdir(), 'reproduce-'));
		try {
			const file = path.join(directory, 'report.json');
			writeFileSync(file, JSON.stringify(server));
			expect((await reproduce([file])).status).toBe('PASS');
			writeFileSync(file, '{not json');
			expect(await reproduce([file])).toMatchObject({ code: 'INVALID_REPORT' });
		} finally {
			rmSync(directory, { recursive: true });
		}
	});
});
