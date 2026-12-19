import { browser } from '$app/env';

class ThemeStore {
	#theme = $state<'light' | 'dark'>('light');

	get current() {
		return this.#theme;
	}

	get isDark() {
		return this.#theme === 'dark';
	}

	toggle() {
		this.#theme = this.#theme === 'light' ? 'dark' : 'light';
		if (!browser) return;
		this.applyToDocument();
		try {
			localStorage.setItem('theme', this.#theme);
		} catch {
			// The choice then lasts until the next full page load.
		}
	}

	// The browser bar matches the top of the page. src/app.html repeats this for the first paint.
	applyToDocument() {
		if (!browser) return;
		document.documentElement.setAttribute('data-theme', this.#theme);
		const topScheme = document.querySelector('[data-dark-top]')?.getClientRects().length ? 'dark' : this.#theme;
		for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
			meta.media = meta.dataset.scheme === topScheme ? 'all' : 'not all';
		}
	}

	// src/app.html has already resolved the stored or system theme.
	init() {
		if (!browser) return;
		this.#theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
		this.applyToDocument();
	}
}

export const themeStore = new ThemeStore();
