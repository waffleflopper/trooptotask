import { MediaQuery } from 'svelte/reactivity';

export const PHONE_QUERY = '(width < 48rem), ((height <= 31.25rem) and (pointer: coarse) and (width >= 35rem))';

/** The second half of `PHONE_QUERY` alone: a phone on its side, the `short-touch:` variant in `app.css`. */
export const SHORT_TOUCH_QUERY = PHONE_QUERY.split(', ')[1];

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
