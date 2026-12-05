// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import ReorderListTest from './ReorderListTest.svelte';

function names(): string[] {
	return screen.getAllByRole('listitem').map((item) => item.textContent?.trim() ?? '');
}

function mockRows(tops: number[]) {
	screen.getAllByRole('listitem').forEach((row, index) => {
		row.getBoundingClientRect = () => ({ top: tops[index], height: 40, bottom: tops[index] + 40 }) as DOMRect;
	});
}

describe('patterns/reorder-list', () => {
	afterEach(cleanup);

	it('moves a row once when Alt+Arrow is pressed on its grip', async () => {
		const onmoved = vi.fn();
		render(ReorderListTest, { props: { onmoved } });

		await fireEvent.keyDown(screen.getByRole('button', { name: 'Reorder Orientation' }), {
			key: 'ArrowDown',
			altKey: true
		});

		expect(onmoved).toHaveBeenCalledTimes(1);
		expect(names()).toEqual(['Paperwork', 'Orientation', 'Training']);
	});

	it('ignores the rows of a list nested inside a row when it places a drop', async () => {
		render(ReorderListTest, { props: { nested: true } });
		const tops: Record<string, [number, number]> = {
			Orientation: [0, 120],
			N1: [10, 40],
			N2: [50, 40],
			Paperwork: [120, 40],
			Training: [160, 40]
		};
		for (const row of document.querySelectorAll<HTMLElement>('[data-reorder-id]')) {
			const [top, height] = tops[row.dataset.reorderId!];
			row.getBoundingClientRect = () => ({ top, height, bottom: top + height }) as DOMRect;
		}
		const grip = screen.getByRole('button', { name: 'Reorder Training' });

		await fireEvent.pointerDown(grip, { button: 0, pointerId: 1, pointerType: 'mouse' });
		await fireEvent.pointerMove(grip, { clientY: 100, pointerId: 1 });
		await fireEvent.pointerUp(grip, { pointerId: 1 });
		await tick();

		const outer = [...screen.getByRole('list', { name: 'Steps' }).children].map(
			(row) => (row as HTMLElement).dataset.reorderId
		);
		expect(outer).toEqual(['Orientation', 'Training', 'Paperwork']);
	});

	it('leaves the order alone when the drag ends where it began or is cancelled', async () => {
		const onmoved = vi.fn();
		render(ReorderListTest, { props: { onmoved } });
		mockRows([0, 40, 80]);
		const grip = screen.getByRole('button', { name: 'Reorder Paperwork' });

		await fireEvent.pointerDown(grip, { button: 0, pointerId: 1, pointerType: 'mouse' });
		await fireEvent.pointerMove(grip, { clientY: 50, pointerId: 1 });
		await fireEvent.pointerUp(grip, { pointerId: 1 });

		await fireEvent.pointerDown(grip, { button: 0, pointerId: 1, pointerType: 'mouse' });
		await fireEvent.pointerMove(grip, { clientY: 5, pointerId: 1 });
		await fireEvent.keyDown(grip, { key: 'Escape' });
		await fireEvent.pointerUp(grip, { pointerId: 1 });

		expect(onmoved).not.toHaveBeenCalled();
		expect(names()).toEqual(['Orientation', 'Paperwork', 'Training']);
	});
});
