import { beforeEach, describe, expect, it, vi } from 'vitest';
import { swipeToDismiss } from './swipe-to-dismiss';

// Only what the gesture reads from an element, so these run without a DOM.
class Node {
	scrollTop = 0;
	touchAction = 'auto';
	dataset: Record<string, string> = { state: 'open' };
	style: Record<string, unknown> & { removeProperty: (name: string) => void } = {
		removeProperty: (name) => delete this.style[name]
	};
	listeners = new Map<string, (event: unknown) => void>();
	constructor(public parentElement: Node | null = null) {}
	closest = () => null;
	matches = () => false;
	addEventListener = (type: string, listener: (event: unknown) => void) => this.listeners.set(type, listener);
	removeEventListener = (type: string) => this.listeners.delete(type);
}

let sheet: Node;
const onDismiss = vi.fn();

function drag(from: Node, down: number, across = 0) {
	const at = (x: number, y: number) => ({ target: from, touches: [{ clientX: x, clientY: y }], cancelable: false });
	sheet.listeners.get('touchstart')!(at(100, 100));
	sheet.listeners.get('touchmove')!(at(100 + across, 100 + down));
	sheet.listeners.get('touchend')!(at(100 + across, 100 + down));
}

beforeEach(() => {
	vi.stubGlobal('Element', Node);
	vi.stubGlobal('document', { activeElement: null });
	vi.stubGlobal('getComputedStyle', (element: Node) => element);
	vi.stubGlobal('requestAnimationFrame', (frame: () => void) => frame());
	onDismiss.mockReset();
	sheet = new Node();
	swipeToDismiss(onDismiss)(sheet as unknown as HTMLElement);
});

describe('swipeToDismiss', () => {
	it('snaps back from a 40px drag', () => {
		drag(sheet, 40);
		expect(onDismiss).not.toHaveBeenCalled();
		expect(sheet.style.translate).toBeUndefined();
	});

	it('closes on a 160px drag', () => {
		drag(sheet, 160);
		expect(onDismiss).toHaveBeenCalledOnce();
	});

	it('slides back when the sheet refuses to close', () => {
		drag(sheet, 160);
		expect(sheet.style.translate).toBeUndefined();
	});

	it('leaves a list that is scrolled down to scroll itself', () => {
		const list = new Node(sheet);
		list.scrollTop = 30;
		drag(new Node(list), 160);
		expect(onDismiss).not.toHaveBeenCalled();
		expect(sheet.style.translate).toBeUndefined();
	});

	it('leaves a drag on a reorder grip to the grip', () => {
		const grip = new Node(sheet);
		grip.touchAction = 'none';
		drag(new Node(grip), 160);
		expect(onDismiss).not.toHaveBeenCalled();
		expect(sheet.style.translate).toBeUndefined();
	});

	it('ignores a sideways or upward drag', () => {
		drag(sheet, 130, 200);
		drag(sheet, -160);
		expect(onDismiss).not.toHaveBeenCalled();
	});
});
