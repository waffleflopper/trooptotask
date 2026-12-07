import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const kit = vi.hoisted(() => ({
	page: {
		url: new URL('https://app.test/org/1/calendar?d=2026-01-01'),
		state: {},
		shallow: null as null | { url: URL }
	},
	updated: { current: false },
	goto: vi.fn(async (_target: string, _options?: unknown) => {})
}));

vi.mock('$app/state', () => ({ page: kit.page, updated: kit.updated }));
vi.mock('$app/navigation', () => ({ goto: kit.goto }));

const { navigateWithoutRefreshOnSameUrlClick } = await import('$lib/utils/sameUrlLinkClick');
const { LatestAddressWriter, writeAddress } = await import('$lib/utils/addressWriter');
const { visibleUrl } = await import('$lib/utils/visibleUrl');

const SHOWN = 'https://app.test/org/1/calendar?d=2026-01-01';

class FakeAnchor {
	constructor(
		readonly href: string,
		readonly target: string,
		readonly download: boolean,
		readonly ancestors: Record<string, string>
	) {}
	get hash() {
		return new URL(this.href).hash;
	}
	hasAttribute(name: string) {
		return name === 'download' && this.download;
	}
	closest(selector: string) {
		const name = selector.slice(1, -1);
		return name in this.ancestors ? { getAttribute: () => this.ancestors[name] } : null;
	}
}

beforeEach(() => {
	kit.page.url = new URL(SHOWN);
	kit.page.shallow = null;
	kit.page.state = {};
	kit.goto.mockReset();
	kit.goto.mockImplementation(async (target: string) => {
		kit.page.shallow = { url: new URL(target, visibleUrl().href) };
	});
	vi.stubGlobal('HTMLAnchorElement', FakeAnchor);
	vi.stubGlobal('location', { href: SHOWN });
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('navigation utility invariants', () => {
	it('a same-URL link click navigates only to the URL already shown, and only for a plain left click on a same-tab link', () => {
		const click = fc.record({
			href: fc.constantFrom(
				SHOWN,
				`${SHOWN}#top`,
				'https://app.test/org/1/people',
				'https://evil.example/org/1/calendar?d=2026-01-01'
			),
			target: fc.constantFrom('', '_self', '_blank'),
			download: fc.boolean(),
			ancestors: fc.constantFrom({}, { 'data-sveltekit-reload': '' }, { 'data-sveltekit-reset': 'false' }),
			button: fc.constantFrom(0, 1),
			modifier: fc.constantFrom('', 'metaKey', 'ctrlKey', 'shiftKey', 'altKey'),
			defaultPrevented: fc.boolean(),
			updated: fc.boolean()
		});
		fc.assert(
			fc.property(click, (c) => {
				kit.goto.mockClear();
				kit.updated.current = c.updated;
				const link = new FakeAnchor(c.href, c.target, c.download, c.ancestors as Record<string, string>);
				const event = {
					button: c.button,
					defaultPrevented: c.defaultPrevented,
					metaKey: c.modifier === 'metaKey',
					ctrlKey: c.modifier === 'ctrlKey',
					shiftKey: c.modifier === 'shiftKey',
					altKey: c.modifier === 'altKey',
					composedPath: () => [{}, link],
					preventDefault: vi.fn()
				};
				navigateWithoutRefreshOnSameUrlClick(event as unknown as MouseEvent);
				if (kit.goto.mock.calls.length === 0) return;
				expect(kit.goto.mock.calls).toEqual([
					[SHOWN, { replace: true, reset: !('data-sveltekit-reset' in c.ancestors) }]
				]);
				expect(event.preventDefault).toHaveBeenCalled();
				expect(c.button === 0 && c.modifier === '' && !c.download && c.target !== '_blank' && !c.updated).toBe(true);
			})
		);
		kit.updated.current = false;
	});

	it('writeAddress keeps every address write on the shown origin and pathname, and skips a replace that changes nothing', async () => {
		const edit = fc.array(fc.tuple(fc.constantFrom('d', 'q', 'next', '//x'), fc.option(fc.string(), { nil: null })), {
			maxLength: 4
		});
		await fc.assert(
			fc.asyncProperty(edit, fc.boolean(), async (changes, push) => {
				kit.goto.mockClear();
				kit.page.shallow = null;
				const expected = new URL(SHOWN);
				const apply = (url: URL) => {
					for (const [key, value] of changes) {
						if (value === null) url.searchParams.delete(key);
						else url.searchParams.set(key, value);
					}
				};
				apply(expected);
				await writeAddress({ url: apply, push });
				if (!push && expected.href === SHOWN) {
					expect(kit.goto).not.toHaveBeenCalled();
					return;
				}
				const [target, options] = kit.goto.mock.calls[0];
				const resolved = new URL(target, SHOWN);
				expect(resolved.href).toBe(expected.href);
				expect(resolved.origin).toBe('https://app.test');
				expect(options).toMatchObject({ shallow: true, replace: !push });
			})
		);
	});

	it('LatestAddressWriter applies the last of a burst of writes and coalesces the middle ones', async () => {
		await fc.assert(
			fc.asyncProperty(fc.array(fc.string({ maxLength: 4 }), { minLength: 1, maxLength: 6 }), async (values) => {
				kit.goto.mockClear();
				kit.page.shallow = null;
				const writer = new LatestAddressWriter();
				const runs = values.map((value) => writer.write({ url: (url) => url.searchParams.set('q', value) }));
				await Promise.all(runs);
				expect(visibleUrl().searchParams.get('q')).toBe(values.at(-1));
				expect(kit.goto.mock.calls.length).toBeLessThanOrEqual(2);
				expect(writer.writing).toBe(false);
			})
		);
	});
});
