export const DETAIL_HEADING = '[data-slot="type-management-workspace-detail-heading"]';
export const LAYOUT = '[data-slot="type-management-workspace-layout"]';

const BELOW_TAILWIND_LG = '(width < 64rem)';

export function isSinglePane() {
	return window.matchMedia(BELOW_TAILWIND_LG).matches;
}

export function whenSinglePaneStarts(onNarrow: () => void) {
	const query = window.matchMedia(BELOW_TAILWIND_LG);
	const listener = (event: MediaQueryListEvent) => {
		if (event.matches) onNarrow();
	};
	query.addEventListener('change', listener);
	return () => query.removeEventListener('change', listener);
}

export function focusDetailHeading(pane: ParentNode | null | undefined) {
	pane?.querySelector<HTMLElement>(DETAIL_HEADING)?.focus();
}
