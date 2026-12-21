/** Space left between the pinned header and the top of the card that is brought into view. */
const BREATHING_ROOM = 12;

/** How much of a card's top must be in view for it to count as in view. */
const MIN_VISIBLE = 96;

/**
 * Scrolls whatever scrolls the agenda, the page on a phone or the list's own box from 768px wide, so the card sits
 * under the pinned header. A card already in view is left where it is. Returns whether it moved the view.
 */
export function revealAgendaDay(scroller: HTMLElement, card: HTMLElement): boolean {
	const cardStyle = getComputedStyle(card);
	const cardTop = card.getBoundingClientRect().top;
	const inBox = getComputedStyle(scroller).overflowY !== 'visible';
	const box = inBox ? scroller.getBoundingClientRect() : null;
	const topEdge = box ? box.top : parseFloat(cardStyle.scrollMarginTop) || 0;
	const bottomEdge = box ? box.bottom : innerHeight - (parseFloat(cardStyle.scrollMarginBottom) || 0);

	if (cardTop >= topEdge && cardTop <= bottomEdge - MIN_VISIBLE) return false;

	const move = cardTop - topEdge - BREATHING_ROOM;
	if (inBox) scroller.scrollTo({ top: scroller.scrollTop + move, behavior: 'instant' });
	else scrollTo({ top: scrollY + move, behavior: 'instant' });
	return true;
}

const BACK_WINDOW_MS = 5000;
let lastPopstate = Number.NEGATIVE_INFINITY;
if (typeof addEventListener === 'function') addEventListener('popstate', () => (lastPopstate = performance.now()));

/** Whether browser Back or Forward moved the page a moment ago. It has put the scroll where the person left it. */
export function cameBackByHistory(): boolean {
	return performance.now() - lastPopstate < BACK_WINDOW_MS;
}
