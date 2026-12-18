import { describe, expect, it } from 'vitest';
import { classifyRepeats, compareDistributions, distribution, abbaOrder, redactAddress } from './performance.mjs';

describe('performance report', () => {
	it('tells a retry, a concurrent duplicate and a sequential repeat apart from the state when each read starts', () => {
		const read = (key: string, startMs: number, endMs: number | null, failed: string | null = null) => ({
			key,
			startMs,
			endMs,
			failed
		});
		const { items, counts } = classifyRepeats([
			read('a', 0, 40, 'HTTP 503'),
			read('a', 50, 90),
			read('b', 10, 60),
			read('b', 20, 70),
			read('c', 0, 10),
			read('c', 30, 40),
			read('d', 0, null),
			read('d', 5, 30),
			read('e', 100, 140, 'HTTP 503'),
			read('e', 120, 160),
			read('e', 170, 180)
		]);
		expect(items.map((item) => `${item.key}:${item.repeat}`)).toEqual([
			'a:null',
			'c:null',
			'd:null',
			'd:concurrent',
			'b:null',
			'b:concurrent',
			'c:sequential',
			'a:retry',
			'e:null',
			'e:concurrent',
			'e:sequential'
		]);
		expect(counts).toEqual({ retry: 1, concurrent: 3, sequential: 2 });
	});

	it('summarizes spread with interpolated quartiles and only calls separated ranges a difference', () => {
		const baseline = distribution([100, 300, 200, 400, Number.NaN]);
		expect(baseline).toEqual({ n: 4, median: 250, p25: 175, p75: 325, min: 100, max: 400 });
		expect(compareDistributions(baseline, distribution([150, 250, 350]))?.reading).toMatch(/^no clear difference/);
		expect(compareDistributions(baseline, distribution([500, 520, 540]))).toEqual({
			medianDeltaMs: 270,
			medianRatio: 2.08,
			reading: 'candidate slower (interquartile ranges separate)'
		});
	});

	it('alternates baseline and candidate so each leads every other round', () => {
		expect(abbaOrder(['baseline', 'candidate'], 3)).toEqual([
			'baseline',
			'candidate',
			'candidate',
			'baseline',
			'baseline',
			'candidate'
		]);
	});

	it('keeps identifiers, emails and secrets out of recorded addresses', () => {
		const origins = { app: ['http://127.0.0.1:4000'], provider: 'http://127.0.0.1:54321' };
		expect(
			redactAddress(
				'http://127.0.0.1:4000/org/301561ca-e29d-4ca3-b183-ad174cf90678/api/x?rangeStart=2026-11-01&email=a%40example.test&token_hash=abc',
				origins
			)
		).toBe('/org/:id/api/x?rangeStart=2026-11-01&email=[email]&token_hash=[redacted]');
		expect(redactAddress('http://127.0.0.1:54321/rest/v1/personnel?apikey=secret', origins)).toBe(
			'provider:/rest/v1/personnel?apikey=[redacted]'
		);
	});
});
