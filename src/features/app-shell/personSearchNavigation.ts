import { page } from '$app/state';
import { writeAddress } from '$lib/utils/addressWriter';

export function isPersonSearchOpen(): boolean {
	return page.state.personSearch === true;
}

export function openPersonSearch() {
	if (!isPersonSearchOpen()) void writeAddress({ push: true, state: { ...page.state, personSearch: true } });
}

// history.back() lands on a later popstate, so a second close before then must not step back past the page.
let closingFrom: App.PageState | null = null;

export function closePersonSearch() {
	if (!isPersonSearchOpen() || closingFrom === page.state) return;
	closingFrom = page.state;
	history.back();
}

export function togglePersonSearch() {
	if (isPersonSearchOpen()) closePersonSearch();
	else openPersonSearch();
}
