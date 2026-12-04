interface NavigationEnd {
	readonly url: URL;
}

export function staysOnPage(navigation: {
	readonly shallow?: boolean;
	readonly from?: NavigationEnd | null;
	readonly to: NavigationEnd | null;
}): boolean {
	const { shallow, from, to } = navigation;
	return shallow === true && !!from && !!to && from.url.pathname === to.url.pathname;
}
