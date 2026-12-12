import { describe, expect, it } from 'vitest';
import { deletionCountdown } from './archiveCountdown';

describe('deletionCountdown', () => {
	it('ends each day at the 05:00 UTC cleanup run and turns amber from 30 days left', () => {
		const archivedAt = '2024-11-02T04:00:00Z';
		expect(deletionCountdown(archivedAt, 24, new Date('2026-10-03T04:59:00Z'))).toMatchObject({
			label: '31 days',
			soon: false
		});
		expect(deletionCountdown(archivedAt, 24, new Date('2026-10-03T05:00:00Z'))).toMatchObject({
			label: '30 days',
			soon: true
		});
		expect(deletionCountdown(archivedAt, 24, new Date('2026-11-01T06:00:00Z'))).toMatchObject({
			label: '1 day',
			soon: true
		});
	});

	it('reads Due now with a full bar once the date passes before the cleanup has run', () => {
		expect(deletionCountdown('2024-11-02T04:00:00Z', 24, new Date('2026-11-02T06:00:00Z'))).toEqual({
			label: 'Due now',
			elapsed: 1,
			soon: true
		});
	});
});
