import { describe, expect, it } from 'vitest';
import { anchorAt, scrollTopAt } from './matrix-virtual-rows';

// A grouped list: a heading, rows, a collapsed group's lone heading, then more rows.
const items = (row: number, group: number) => [
	{ key: 'group:a', height: group },
	...Array.from({ length: 10 }, (_, index) => ({ key: `a${index}`, height: row })),
	{ key: 'group:b', height: group },
	...Array.from({ length: 10 }, (_, index) => ({ key: `c${index}`, height: row }))
];

/** The place a reader keeps when the rows change height: same first item, same distance into it. */
function keepPlace(scrollTop: number, before: ReturnType<typeof items>, after: ReturnType<typeof items>) {
	const anchor = anchorAt(before, scrollTop);
	return anchor && scrollTopAt(after, anchor);
}

describe('keeping a place when row heights change', () => {
	const tall = items(44, 33);
	const short = items(40, 33);

	it('keeps the first visible row and how far into it the view is', () => {
		// Row c3 starts after the group heading, ten rows, the second heading and three rows.
		const top = 33 + 10 * 44 + 33 + 3 * 44 + 12;
		expect(anchorAt(tall, top)).toEqual({ key: 'c3', offset: 12 });
		expect(keepPlace(top, tall, short)).toBe(33 + 10 * 40 + 33 + 3 * 40 + 12);
	});

	it('keeps a group heading that is first in view', () => {
		const top = 33 + 10 * 44 + 5;
		expect(anchorAt(tall, top)).toEqual({ key: 'group:b', offset: 5 });
		expect(keepPlace(top, tall, items(40, 40))).toBe(40 + 400 + 5);
	});

	it('stays at the top', () => {
		expect(keepPlace(0, tall, short)).toBe(0);
	});

	it('follows a row whose height shrinks without leaving it', () => {
		expect(keepPlace(33 + 44 + 43, tall, short)).toBe(33 + 40 + 39);
	});

	it('returns null when the item is gone', () => {
		expect(scrollTopAt(short.slice(1), { key: 'group:a', offset: 0 })).toBeNull();
		expect(anchorAt([], 10)).toBeNull();
	});

	it('works for any height change', () => {
		expect(keepPlace(33 + 5 * 44 + 20, tall, items(36, 33))).toBe(33 + 5 * 36 + 20);
		expect(keepPlace(33 + 5 * 44 + 20, tall, items(52, 33))).toBe(33 + 5 * 52 + 20);
	});
});
