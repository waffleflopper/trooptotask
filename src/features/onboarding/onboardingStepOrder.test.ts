import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { byStepOrder } from './onboardingStepOrder';

const step = fc.record({
	id: fc.uuid().map((value) => value.toLowerCase()),
	sortOrder: fc.integer({ min: 0, max: 3 }),
	templateStepId: fc.constantFrom(null, '00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000f2')
});

describe('byStepOrder', () => {
	it('orders by sort order, then breaks a tie by id', () => {
		const first = { id: '00000000-0000-4000-8000-000000000001', sortOrder: 2 };
		const second = { id: '00000000-0000-4000-8000-000000000002', sortOrder: 2 };
		const later = { id: '00000000-0000-4000-8000-000000000000', sortOrder: 3 };
		expect([later, second, first].sort(byStepOrder)).toEqual([first, second, later]);
		expect([later, first, second].sort(byStepOrder)).toEqual([first, second, later]);
	});

	it('breaks a tie between copies of template steps in the order of those template steps', () => {
		const copyOfFirst = {
			id: '00000000-0000-4000-8000-000000000009',
			sortOrder: 2,
			templateStepId: '00000000-0000-4000-8000-0000000000f1'
		};
		const copyOfSecond = {
			id: '00000000-0000-4000-8000-000000000008',
			sortOrder: 2,
			templateStepId: '00000000-0000-4000-8000-0000000000f2'
		};
		expect([copyOfSecond, copyOfFirst].sort(byStepOrder)).toEqual([copyOfFirst, copyOfSecond]);
	});

	it('is a total order, so any arrangement of the same steps sorts to the same list', () => {
		fc.assert(
			fc.property(fc.uniqueArray(step, { selector: (item) => item.id, maxLength: 12 }), fc.nat(), (steps, shift) => {
				const turn = steps.length ? shift % steps.length : 0;
				const rotated = [...steps.slice(turn), ...steps.slice(0, turn)];
				expect([...steps].sort(byStepOrder)).toEqual(rotated.sort(byStepOrder));
				expect([...steps].reverse().sort(byStepOrder)).toEqual([...steps].sort(byStepOrder));
			})
		);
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
