import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { CLEANUP_RUN_HOUR_UTC, nominalRetentionDeletionRun, retentionCutoff } from './retentionCutoff';

const cases = [
	{
		name: 'archived a millisecond before the run hour',
		archivedAt: '2024-11-02T04:59:59.999Z',
		months: 24,
		run: '2026-11-02T05:00:00.000Z'
	},
	{
		name: 'archived exactly at the run hour',
		archivedAt: '2024-11-02T05:00:00.000Z',
		months: 24,
		run: '2026-11-02T05:00:00.000Z'
	},
	{
		name: '31 Jan into a 28-day February',
		archivedAt: '2025-01-31T12:00:00.000Z',
		months: 1,
		run: '2025-03-01T05:00:00.000Z'
	},
	{
		name: 'leap day into a common year',
		archivedAt: '2024-02-29T12:00:00.000Z',
		months: 12,
		run: '2025-03-01T05:00:00.000Z'
	},
	{ name: 'across a year end', archivedAt: '2025-12-15T10:00:00.000Z', months: 3, run: '2026-03-16T05:00:00.000Z' }
];

describe('nominalRetentionDeletionRun', () => {
	it.each(cases)('$name', ({ archivedAt, months, run }) => {
		const deletion = nominalRetentionDeletionRun(archivedAt, months);

		expect(deletion.toISOString()).toBe(run);
		expect(archivedAt <= retentionCutoff(deletion, months)).toBe(true);
		const dayBefore = new Date(deletion.getTime() - 24 * 60 * 60 * 1000);
		expect(archivedAt <= retentionCutoff(dayBefore, months)).toBe(false);
	});

	it.each([
		{ archivedAt: 'not a date', months: 24 },
		{ archivedAt: '2024-11-02T03:00:00.000Z', months: 0 },
		{ archivedAt: '2024-11-02T03:00:00.000Z', months: 1.5 },
		{ archivedAt: '2024-11-02T03:00:00.000Z', months: Number.NaN }
	])('rejects archivedAt=$archivedAt months=$months', ({ archivedAt, months }) => {
		expect(() => nominalRetentionDeletionRun(archivedAt, months)).toThrow(RangeError);
	});
});

describe('CLEANUP_RUN_HOUR_UTC', () => {
	it('matches the daily hour Vercel runs the archived records cleanup', () => {
		const cleanup = (
			JSON.parse(readFileSync(new URL('../../../vercel.json', import.meta.url), 'utf8')) as {
				crons: { path: string; schedule: string }[];
			}
		).crons.find((cron) => cron.path === '/api/cleanup-archived-records');

		expect(cleanup?.schedule).toBe(`0 ${CLEANUP_RUN_HOUR_UTC} * * *`);
	});
});
