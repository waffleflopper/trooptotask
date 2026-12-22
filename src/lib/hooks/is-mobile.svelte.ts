import { MediaQuery } from 'svelte/reactivity';

/** A phone on its side, the `short-touch:` variant in `app.css`. */
export const SHORT_TOUCH_QUERY = '((height <= 31.25rem) and (pointer: coarse) and (width >= 35rem))';

export const PHONE_QUERY = `(width < 48rem), ${SHORT_TOUCH_QUERY}`;

export class IsMobile extends MediaQuery {
	constructor() {
		super(PHONE_QUERY);
	}
}

/** For the few parts that change what they hold on a phone on its side, not only how it looks. */
export class IsShortTouch extends MediaQuery {
	constructor() {
		super(SHORT_TOUCH_QUERY);
	}
}
