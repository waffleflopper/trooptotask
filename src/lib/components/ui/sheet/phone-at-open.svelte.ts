/** Tailwind's `max-sm`. */
const PHONE_QUERY = '(width < 40rem)';

/**
 * Whether something that opens as a sheet on a phone should do so. Read from CSS when it opens, so the first
 * frame is already right, and held while it is open, so rotating cannot remount a half-filled form.
 */
export class PhoneAtOpen {
	#held = false;
	#current: boolean;

	constructor(isOpen: () => boolean) {
		this.#current = $derived.by(() => {
			if (isOpen() && typeof window !== 'undefined') this.#held = window.matchMedia(PHONE_QUERY).matches;
			return this.#held;
		});
	}

	get current() {
		return this.#current;
	}
}
