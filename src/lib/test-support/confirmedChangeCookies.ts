import { readConfirmedChangeCookies, type ConfirmedChangesByTab } from '$lib/stores/core';

export function confirmedChangesSentNow(): ConfirmedChangesByTab {
	return readConfirmedChangeCookies(
		document.cookie
			.split('; ')
			.filter(Boolean)
			.map((pair) => ({ name: pair.slice(0, pair.indexOf('=')), value: pair.slice(pair.indexOf('=') + 1) }))
	);
}
