import { describe, expect, it, vi } from 'vitest';
import { pageFirst } from './page-first';

const VIEWPORT = 800;

/** A grid at the end of a page that can scroll `travel` pixels. */
function gridAtPageEnd(travel: number) {
	const marks = new Set<string>();
	const listeners = { page: () => {}, grid: () => {}, resize: () => {} };
	const page = { scrollHeight: VIEWPORT + travel };
	const grid = {
		scrollTop: 0,
		toggleAttribute: (name: string, on: boolean) => void (on ? marks.add(name) : marks.delete(name)),
		addEventListener: (_: string, listener: () => void) => (listeners.grid = listener),
		removeEventListener: () => {}
	};
	vi.stubGlobal('innerHeight', VIEWPORT);
	vi.stubGlobal('scrollY', 0);
	vi.stubGlobal('document', { documentElement: page, body: {} });
	vi.stubGlobal('addEventListener', (_: string, listener: () => void) => (listeners.page = listener));
	vi.stubGlobal('removeEventListener', () => {});
	vi.stubGlobal(
		'ResizeObserver',
		class {
			constructor(callback: () => void) {
				listeners.resize = callback;
			}
			observe() {}
			disconnect() {}
		}
	);
	pageFirst(grid as unknown as HTMLElement);

	return {
		grid,
		held: () => marks.has('data-page-first'),
		scrollPage(to: number) {
			vi.stubGlobal('scrollY', to);
			listeners.page();
		},
		scrollGrid(to: number) {
			grid.scrollTop = to;
			listeners.grid();
		},
		resizePage(newTravel: number) {
			page.scrollHeight = VIEWPORT + newTravel;
			listeners.resize();
		}
	};
}

describe('pageFirst', () => {
	it('holds the grid until the page reaches its end', () => {
		const { held, scrollPage } = gridAtPageEnd(400);

		expect(held()).toBe(true);
		scrollPage(399.5);
		expect(held()).toBe(false);
		scrollPage(200);
		expect(held()).toBe(true);
	});

	it('never holds a grid that is already scrolled', () => {
		const { held, scrollPage, scrollGrid } = gridAtPageEnd(400);

		scrollPage(400);
		scrollGrid(900);
		scrollPage(200);
		expect(held()).toBe(false);
	});

	it('returns the grid to its top when the page returns to its top', () => {
		const { grid, held, scrollPage, scrollGrid } = gridAtPageEnd(400);

		scrollPage(400);
		scrollGrid(900);
		scrollPage(0);
		expect(grid.scrollTop).toBe(0);
		expect(held()).toBe(true);
	});

	it('leaves the grid scrolling when the page cannot scroll, even if it could a moment ago', () => {
		expect(gridAtPageEnd(0).held()).toBe(false);

		const { held, resizePage } = gridAtPageEnd(400);
		resizePage(0);
		expect(held()).toBe(false);
	});
});
