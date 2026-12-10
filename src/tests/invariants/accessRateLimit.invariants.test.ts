import { createHash } from 'node:crypto';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkDurableRateLimit, type DurableRateLimitStore } from '$lib/access/durableRateLimit.server';

const NOW = new Date('2026-09-17T12:00:00Z');
let checkRateLimit: typeof import('$lib/access/rateLimit.server').checkRateLimit;

const RATE_LIMIT_TABLE_MIRROR = [
	{ path: '/auth/renew-invite', method: 'POST', limit: 5, windowMs: 3_600_000 },
	{ path: '/auth/login', method: 'POST', limit: 10, windowMs: 900_000 },
	{ path: '/org/alpha/api/errors', method: 'POST', limit: 20, windowMs: 60_000 },
	{ path: '/org/alpha/api/export', method: 'POST', limit: 10, windowMs: 3_600_000 },
	{ path: '/org/alpha/api/personnel', method: 'POST', limit: 30, windowMs: 60_000 },
	{ path: '/admin/api/search', method: 'GET', limit: 30, windowMs: 60_000 },
	{ path: '/admin/api/suspend', method: 'POST', limit: 10, windowMs: 900_000 },
	{ path: '/admin/announcements', method: 'POST', limit: 20, windowMs: 60_000 },
	{ path: '/api/announcements/dismiss', method: 'POST', limit: 20, windowMs: 60_000 },
	{ path: '/org/alpha/personnel', method: 'GET', limit: 60, windowMs: 60_000 }
] as const;

beforeEach(async () => {
	vi.useFakeTimers();
	vi.setSystemTime(NOW);
	vi.resetModules();
	({ checkRateLimit } = await import('$lib/access/rateLimit.server'));
});

afterEach(() => {
	vi.clearAllTimers();
	vi.useRealTimers();
});

describe('access rate limit invariants', () => {
	it('PROVEN by exhaustion: each rule admits exactly its budget per window and flags only the first refusal', () => {
		RATE_LIMIT_TABLE_MIRROR.forEach((rule, index) => {
			const ip = `198.51.100.${index}`;
			for (let n = 1; n <= rule.limit; n++)
				expect(checkRateLimit(ip, rule.path, rule.method)).toEqual({ limited: false });
			const first = checkRateLimit(ip, rule.path, rule.method);
			expect(first).toEqual({ limited: true, retryAfterMs: rule.windowMs, firstRefusal: true });
			for (let n = 0; n < 2; n++)
				expect(checkRateLimit(ip, rule.path, rule.method)).toMatchObject({ firstRefusal: false });
		});
	});

	it('PROVEN by exhaustion: one IP spending a budget never limits another IP', () => {
		for (const rule of RATE_LIMIT_TABLE_MIRROR) {
			for (let n = 0; n <= rule.limit; n++) checkRateLimit('203.0.113.1', rule.path, rule.method);
			expect(checkRateLimit('203.0.113.1', rule.path, rule.method).limited).toBe(true);
			expect(checkRateLimit('203.0.113.2', rule.path, rule.method)).toEqual({ limited: false });
		}
	});

	it('HOLDS (tested): Retry-After is honest, refused one millisecond early and admitted on time', () => {
		let run = 0;
		fc.assert(
			fc.property(
				fc.constantFrom(...RATE_LIMIT_TABLE_MIRROR),
				fc.array(fc.nat({ max: 999 }), { minLength: 61, maxLength: 90 }),
				(rule, fractions) => {
					vi.setSystemTime(NOW);
					const ip = `192.0.2.${run++}`;
					let refusals = 0;
					for (const fraction of fractions) {
						vi.advanceTimersByTime(Math.floor((fraction * rule.windowMs) / ((rule.limit + 1) * 1000)));
						const result = checkRateLimit(ip, rule.path, rule.method);
						if (!result.limited) continue;
						refusals++;
						expect(result.retryAfterMs).toBeGreaterThan(0);
						expect(result.retryAfterMs).toBeLessThanOrEqual(rule.windowMs);
						vi.advanceTimersByTime(result.retryAfterMs - 1);
						expect(checkRateLimit(ip, rule.path, rule.method).limited).toBe(true);
						vi.advanceTimersByTime(1);
						expect(checkRateLimit(ip, rule.path, rule.method)).toEqual({ limited: false });
					}
					expect(refusals).toBeGreaterThan(0);
				}
			),
			{ numRuns: 60 }
		);
	});

	it('HOLDS (tested): a durable decision consults one bucket per non-blank dimension and is limited exactly when one of them is, waiting for the longest', async () => {
		const dimension = fc.record({
			name: fc.constantFrom('email', 'ip', 'user'),
			value: fc.oneof(
				fc.constant(null),
				fc.constant(undefined),
				fc.constantFrom('', '  ', '\t', 'a@x.mil', ' a@x.mil '),
				fc.string()
			)
		});
		await fc.assert(
			fc.asyncProperty(
				fc.array(fc.tuple(dimension, fc.option(fc.integer({ min: 0, max: 900_000 }))), { maxLength: 5 }),
				async (entries) => {
					const verdicts = new Map<string, number | null>();
					const consulted: string[] = [];
					const store: DurableRateLimitStore = {
						async checkBucket({ key }) {
							consulted.push(key);
							const wait = verdicts.get(key) ?? null;
							return wait === null ? { limited: false } : { limited: true, retryAfterMs: wait };
						}
					};
					const live = entries.flatMap(([d, wait]) => {
						const value = d.value?.trim();
						if (!value) return [];
						return [
							{ name: d.name, key: `sign-in:${d.name}:${createHash('sha256').update(value).digest('hex')}`, wait }
						];
					});
					for (const { key, wait } of live) verdicts.set(key, wait);
					const decision = await checkDurableRateLimit({
						namespace: 'sign-in',
						dimensions: entries.map(([d]) => d),
						windowMs: 900_000,
						maxRequests: 10,
						now: NOW,
						store
					});
					expect(consulted.toSorted()).toEqual(live.map(({ key }) => key).toSorted());
					const limited = live.filter(({ key }) => verdicts.get(key) !== null);
					expect(decision).toEqual({
						namespace: 'sign-in',
						dimensions: live.map(({ name }) => name),
						limitedDimensions: limited.map(({ name }) => name),
						windowMs: 900_000,
						maxRequests: 10,
						limited: limited.length > 0,
						...(limited.length > 0 && { retryAfterMs: Math.max(...limited.map(({ key }) => verdicts.get(key)!)) })
					});
				}
			)
		);
	});

	it('the four write methods share one write budget across organization API paths and organizations', () => {
		const paths = ['/org/alpha/api/personnel', '/org/bravo/api/groups'];
		const methods = ['POST', 'PUT', 'PATCH', 'DELETE'];
		for (let n = 0; n < 30; n++)
			expect(checkRateLimit('198.51.100.250', paths[n % 2], methods[n % 4])).toEqual({ limited: false });
		for (const path of paths)
			for (const method of methods) expect(checkRateLimit('198.51.100.250', path, method).limited).toBe(true);
	});

	it('PROVEN by exhaustion: every write method to the organization API spends the 30-per-minute write budget', () => {
		['POST', 'PUT', 'PATCH', 'DELETE'].forEach((method, index) => {
			const ip = `198.51.100.${200 + index}`;
			for (let n = 1; n <= 30; n++)
				expect(checkRateLimit(ip, '/org/alpha/api/personnel', method)).toEqual({ limited: false });
			expect(checkRateLimit(ip, '/org/alpha/api/personnel', method)).toMatchObject({
				limited: true,
				retryAfterMs: 60_000
			});
		});
	});
});
