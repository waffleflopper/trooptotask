import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	parseCriticalTasksMatrixExportInput,
	parseCriticalTasksReportInput,
	toCriticalTasksMatrixExportInput,
	toCriticalTasksReportInput
} from './reportInput';

function event(query: string, timeZone?: string) {
	return {
		url: new URL(`https://trooptotask.test/reports?${query}`),
		cookies: { get: (name: string) => (name === 't2t_tz' ? timeZone : undefined) }
	} as never;
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date('2026-10-15T02:00:00Z'));
});
afterEach(() => vi.useRealTimers());

describe('critical task report input parsing', () => {
	it('evaluates reports and matrix exports on the viewer day from the time zone cookie', () => {
		const report = toCriticalTasksReportInput(parseCriticalTasksReportInput(event('', 'America/Los_Angeles')));
		const matrix = toCriticalTasksMatrixExportInput(
			parseCriticalTasksMatrixExportInput(event('', 'America/Los_Angeles'))
		);

		expect([report.asOf, matrix.asOf]).toEqual(['2026-10-14', '2026-10-14']);
		expect(report.timeZone).toBe('America/Los_Angeles');
	});
});
