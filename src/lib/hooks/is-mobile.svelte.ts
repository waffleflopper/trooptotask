import { MediaQuery } from 'svelte/reactivity';

export const PHONE_QUERY = '(width < 48rem), ((height <= 31.25rem) and (pointer: coarse) and (width >= 35rem))';

export class IsMobile extends MediaQuery {
	constructor() {
		super(PHONE_QUERY);
	}
}
