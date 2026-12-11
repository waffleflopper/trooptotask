import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { byStepOrder } from './onboardingStepOrder';

describe('byStepOrder', () => {
	it('orders by sort order, then breaks a tie by id', () => {
		const first = { id: '00000000-0000-4000-8000-000000000001', sortOrder: 2 };
		const second = { id: '00000000-0000-4000-8000-000000000002', sortOrder: 2 };
		const later = { id: '00000000-0000-4000-8000-000000000000', sortOrder: 3 };
		expect([later, second, first].sort(byStepOrder)).toEqual([first, second, later]);
		expect([later, first, second].sort(byStepOrder)).toEqual([first, second, later]);
	});

	it('agrees with the byte order Postgres gives a uuid, which the database readers tie-break on', () => {
		fc.assert(
			fc.property(fc.uuid(), fc.uuid(), (left, right) => {
				const a = { id: left.toLowerCase(), sortOrder: 0 };
				const b = { id: right.toLowerCase(), sortOrder: 0 };
				const hex = (value: string) => Buffer.from(value.replaceAll('-', ''), 'hex');
				expect(Math.sign(byStepOrder(a, b))).toBe(Math.sign(Buffer.compare(hex(a.id), hex(b.id))));
			})
		);
	});
});
