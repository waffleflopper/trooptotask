import { describe, expect, it } from 'vitest';
import { laneCap } from './laneCap';

// A 44px date row over an Events lane of 44px and duty lanes of 26px.
const edges = [
	{ top: 44, bottom: 88 },
	{ top: 88, bottom: 114 },
	{ top: 114, bottom: 140 }
];

describe('laneCap', () => {
	it('leaves a header that fits whole', () => {
		expect(laneCap(100, 90, edges.slice(0, 1), 6)).toBeNull();
	});

	it('cuts where asked when that is well inside a lane', () => {
		expect(laneCap(100, 140, edges, 6)).toBe(100);
	});

	it('moves a cut that lands on a lane edge to the middle of that lane', () => {
		expect(laneCap(88, 140, edges, 6)).toBe(101);
		expect(laneCap(91, 140, edges, 6)).toBe(101);
		expect(laneCap(111, 140, edges, 6)).toBe(101);
	});

	it('moves a cut off the gap between lanes', () => {
		expect(laneCap(114, 140, edges, 6)).toBe(127);
	});
});
