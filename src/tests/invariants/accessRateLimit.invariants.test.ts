import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	checkDurableRateLimit,
	hashRateLimitDimension,
	type DurableRateLimitStore
} from '$lib/access/durableRateLimit.server';

const NOW = new Date('2026-09-17T12:00:00Z');
let checkRateLimit: typeof import('$lib/access/rateLimit.server').checkRateLimit;

// One request per rule in rateLimit.server.ts:28-49, in table order, with the budget that rule promises.
const RULES = [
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
		// Domain: every rule in the table x request numbers 1..limit+3 inside one window.
		RULES.forEach((rule, index) => {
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
		for (const rule of RULES) {
			for (let n = 0; n <= rule.limit; n++) checkRateLimit('203.0.113.1', rule.path, rule.method);
			expect(checkRateLimit('203.0.113.1', rule.path, rule.method).limited).toBe(true);
			expect(checkRateLimit('203.0.113.2', rule.path, rule.method)).toEqual({ limited: false });
		}
	});

	it('HOLDS (tested): Retry-After is honest, refused one millisecond early and admitted on time', () => {
		// Each gap is a random fraction of windowMs / (limit + 1), so the first limit + 1 requests always land in one
		// window and every run reaches at least one refusal.
		let run = 0;
		fc.assert(
			fc.property(
				fc.constantFrom(...RULES),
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

	it('HOLDS (tested): a durable decision is limited exactly when a non-blank dimension bucket is, waiting for the longest', async () => {
		const dimension = fc.record({
			name: fc.constantFrom('email', 'ip', 'user'),
			value: fc.oneof(fc.constant(null), fc.constant(undefined), fc.constantFrom('', '  ', '\t'), fc.string())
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
					const live = entries.filter(([d]) => d.value?.trim());
					for (const [d, wait] of live) {
						verdicts.set(`sign-in:${d.name}:${hashRateLimitDimension(d.value!.trim())}`, wait);
					}
					const decision = await checkDurableRateLimit({
						namespace: 'sign-in',
						dimensions: entries.map(([d]) => d),
						windowMs: 900_000,
						maxRequests: 10,
						now: NOW,
						store
					});
					expect(consulted).toHaveLength(live.length);
					for (const key of consulted) expect(key).toMatch(/^sign-in:(email|ip|user):[0-9a-f]{64}$/);
					const waits = consulted.map((key) => verdicts.get(key)).filter((w): w is number => w != null);
					expect(decision.limited).toBe(waits.length > 0);
					if (decision.limited) expect(decision.retryAfterMs).toBe(Math.max(...waits));
				}
			)
		);
	});

	describe('counterexamples', () => {
		it('PATCH writes to the organization API skip the 30-per-minute write budget and get the 60-per-minute catch-all', () => {
			// PATCH handlers exist under this prefix, e.g. src/routes/org/[orgId]/api/personnel/+server.ts.
			for (let n = 1; n <= 31; n++) {
				expect(checkRateLimit('198.51.100.200', '/org/alpha/api/personnel', 'POST').limited).toBe(n > 30);
			}
			for (let n = 1; n <= 60; n++) {
				expect(checkRateLimit('198.51.100.201', '/org/alpha/api/personnel', 'PATCH')).toEqual({ limited: false });
			}
			expect(checkRateLimit('198.51.100.201', '/org/alpha/api/personnel', 'PATCH')).toMatchObject({
				limited: true,
				retryAfterMs: 60_000
			});
		});
	});
});
