import { MediaQuery } from 'svelte/reactivity';

// The same rule as the `max-md:` variant in src/app.css.
export const PHONE_QUERY = '(width < 48rem), ((height <= 31.25rem) and (pointer: coarse))';

export class IsMobile extends MediaQuery {
	/** Pass a breakpoint to ask about width alone. */
	constructor(breakpoint?: number) {
		super(breakpoint === undefined ? PHONE_QUERY : `max-width: ${breakpoint - 1}px`);
	}
}
