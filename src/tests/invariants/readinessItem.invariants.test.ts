import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { currencyStatus } from '$lib/domain/currencyStatus';
import { compareReadinessItems, previewRenewal, type ReadinessItemStatus } from '$lib/domain/readinessItem';
import { addDays, fromDayNumber, toDayNumber } from '$lib/utils/dayNumber';

const dateKey = fc
	.integer({ min: toDayNumber('2023-01-01'), max: toDayNumber('2070-12-31') })
	.map((day) => fromDayNumber(day));

describe('readiness item invariants', () => {
	const statuses: ReadinessItemStatus[] = ['expired', 'missing', 'expiring', 'current'];
	const item = fc.record({
		status: fc.constantFrom(...statuses),
		daysUntilExpiration: fc.option(fc.integer({ min: -3, max: 3 }), { nil: null }),
		name: fc.constantFrom('CPR', 'cpr', 'BLS', 'Range', 'Ränge', '')
	});

	it('compareReadinessItems is a consistent sort order: antisymmetric and transitive', () => {
		fc.assert(
			fc.property(item, item, item, (a, b, c) => {
				expect(Math.sign(compareReadinessItems(a, b))).toBe(0 - Math.sign(compareReadinessItems(b, a)));
				if (compareReadinessItems(a, b) <= 0 && compareReadinessItems(b, c) <= 0) {
					expect(compareReadinessItems(a, c)).toBeLessThanOrEqual(0);
				}
			})
		);
	});

	it('the renewal preview and currency classification agree on the expiry day: lapsed only after it', () => {
		fc.assert(
			fc.property(dateKey, fc.integer({ min: -3, max: 3 }), (expires, offset) => {
				const asOf = addDays(expires, offset);
				const preview = previewRenewal(expires, 12, asOf);
				const status = currencyStatus(
					{ completionDate: '2023-01-01', expirationDate: expires },
					{ warnBands: [{ id: 'w', withinDays: 30 }] },
					asOf
				);
				expect(preview.tone === 'expired').toBe(status.state === 'expired');
				expect(preview.tone === 'expired').toBe(offset > 0);
			})
		);
	});
});
