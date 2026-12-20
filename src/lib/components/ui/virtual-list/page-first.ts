/**
 * Makes the page scroll to its end before the grid that ends it scrolls. The grid carries `data-page-first` while the
 * page still has to move, and only that mark may turn its vertical scroll off. A grid that is already scrolled is never
 * marked, so no failure can lock rows out of reach.
 */
export function pageFirst(grid: HTMLElement) {
	let pageMoved = scrollY > 0;

	function mark() {
		const pageAtEnd = scrollY + innerHeight >= document.documentElement.scrollHeight - 1;
		grid.toggleAttribute('data-page-first', grid.scrollTop <= 0 && !pageAtEnd);
	}

	function followPage() {
		// A page back at its top takes the grid back too, or rows would stay hidden above a grid that cannot scroll.
		if (pageMoved && scrollY <= 0) grid.scrollTop = 0;
		pageMoved = scrollY > 0;
		mark();
	}

	mark();
	// The body changes height when content above the grid does, which can happen without a scroll.
	const observer = new ResizeObserver(mark);
	observer.observe(grid);
	observer.observe(document.body);
	addEventListener('scroll', followPage, { passive: true });
	grid.addEventListener('scroll', mark, { passive: true });

	return () => {
		observer.disconnect();
		removeEventListener('scroll', followPage);
		grid.removeEventListener('scroll', mark);
	};
}
