import type { Attachment } from 'svelte/attachments';

/**
 * A phone's on-screen keyboard covers the page without resizing it, so a sheet fixed to the bottom would sit
 * behind it. Lift the sheet by the hidden height and keep the focused field in view.
 */
export const keepAboveKeyboard: Attachment<HTMLElement> = (sheet) => {
	const viewport = window.visualViewport;
	if (!viewport) return;

	const fit = () => {
		// A pinch zoom also shrinks the visual viewport; that is not a keyboard.
		const zoomed = viewport.scale > 1.01;
		const covered = zoomed ? 0 : Math.round(window.innerHeight - viewport.height - viewport.offsetTop);
		if (covered <= 0) {
			sheet.style.removeProperty('bottom');
			sheet.style.removeProperty('max-height');
			return;
		}
		sheet.style.bottom = `${covered}px`;
		sheet.style.maxHeight = `calc(${Math.round(viewport.height)}px - var(--safe-top) - 0.5rem)`;
		const focused = document.activeElement;
		if (focused instanceof HTMLElement && sheet.contains(focused)) focused.scrollIntoView({ block: 'nearest' });
	};

	viewport.addEventListener('resize', fit);
	viewport.addEventListener('scroll', fit);
	sheet.addEventListener('focusin', fit);
	fit();
	return () => {
		viewport.removeEventListener('resize', fit);
		viewport.removeEventListener('scroll', fit);
		sheet.removeEventListener('focusin', fit);
	};
};
