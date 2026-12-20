import type { Attachment } from 'svelte/attachments';

export const SWIPE_DISMISS_DISTANCE = 120;

// A drag down on these edits them, so it never moves the sheet.
const OWNS_DRAG = 'textarea, canvas, input[type="range"], [contenteditable="true"], [data-no-swipe]';

// A list scrolled down scrolls back up first, and a control that turns touch scrolling off, such as a
// reorder grip, is dragged itself.
function claimsDrag(from: Element, sheet: Element): boolean {
	for (let element: Element | null = from; element; element = element.parentElement) {
		if (element.scrollTop > 0) return true;
		if (element === sheet) break;
		if (getComputedStyle(element).touchAction === 'none') return true;
	}
	return false;
}

/**
 * Lets a thumb drag a bottom sheet down to close it. Touch events, not pointer events: the browser cancels
 * a pointer as soon as it starts to scroll, which would end the drag on any sheet with a scrollable body.
 */
export function swipeToDismiss(onDismiss: () => void): Attachment<HTMLElement> {
	return (sheet) => {
		let start: { x: number; y: number } | null = null;
		let distance = 0;

		function settle() {
			start = null;
			distance = 0;
			sheet.style.removeProperty('transition');
			sheet.style.removeProperty('translate');
		}

		function begin(event: TouchEvent) {
			if (start) settle();
			const target = event.target;
			if (event.touches.length !== 1 || !(target instanceof Element)) return;
			if (target.closest(OWNS_DRAG) || (target === document.activeElement && target.matches('input'))) return;
			if (claimsDrag(target, sheet)) return;
			start = { x: event.touches[0].clientX, y: event.touches[0].clientY };
		}

		function move(event: TouchEvent) {
			if (!start) return;
			if (event.touches.length !== 1) return settle();
			const across = event.touches[0].clientX - start.x;
			const down = event.touches[0].clientY - start.y;
			if (distance === 0 && (down <= 0 || Math.abs(across) > down)) {
				if (down !== 0 || across !== 0) start = null;
				return;
			}
			if (event.cancelable) event.preventDefault();
			distance = Math.max(down, 1);
			sheet.style.transition = 'none';
			sheet.style.translate = `0 ${distance}px`;
		}

		function end() {
			if (distance < SWIPE_DISMISS_DISTANCE) return settle();
			start = null;
			distance = 0;
			sheet.style.removeProperty('transition');
			onDismiss();
			// A dismissed sheet animates out from under the finger; one that refused slides back.
			requestAnimationFrame(() => {
				if (sheet.dataset.state !== 'closed') settle();
			});
		}

		sheet.addEventListener('touchstart', begin, { passive: true });
		sheet.addEventListener('touchmove', move, { passive: false });
		sheet.addEventListener('touchend', end);
		sheet.addEventListener('touchcancel', settle);
		return () => {
			sheet.removeEventListener('touchstart', begin);
			sheet.removeEventListener('touchmove', move);
			sheet.removeEventListener('touchend', end);
			sheet.removeEventListener('touchcancel', settle);
		};
	};
}
