import { goto } from '$app/navigation';
import { page } from '$app/state';
import { visibleUrl } from '$lib/utils/visibleUrl';
import { HELP_PARAM, helpLocation } from '$features/help/contracts';

function helpDepth(): number {
	return page.state.help?.depth ?? 0;
}

function withHelp(help: App.PageState['help']): App.PageState {
	return { ...page.state, help };
}

export function openHelp() {
	void goto(helpLocation(visibleUrl(), ''), { shallow: true, state: withHelp({ guide: null, depth: 1 }) });
}

export function openHelpGuide(id: string) {
	const depth = helpDepth();
	const push = depth === 1 && page.state.help?.guide === null;
	void goto(helpLocation(visibleUrl(), id), {
		shallow: true,
		replace: !push,
		state: withHelp(depth > 0 ? { guide: id, depth: push ? depth + 1 : depth } : undefined)
	});
}

export function showHelpList() {
	const depth = helpDepth();
	void goto(helpLocation(visibleUrl(), ''), {
		shallow: true,
		replace: true,
		state: withHelp(depth > 0 ? { guide: null, depth } : undefined)
	});
}

let closingTo: { pathname: string; location: string } | null = null;

export function closeHelp() {
	const depth = helpDepth();
	const url = visibleUrl();
	const location = helpLocation(url, undefined);
	if (depth === 0) {
		void goto(location, { shallow: true, replace: true, state: withHelp(null) });
		return;
	}
	closingTo = { pathname: url.pathname, location };
	history.go(-depth);
}

type HelpState = NonNullable<App.PageState['help']>;

let lastHelp: { pathname: string; entries: number; help: HelpState } | null = null;

export function keepHelpState() {
	const help = page.state.help;
	const url = visibleUrl();
	if (closingTo && (closingTo.pathname !== url.pathname || !help)) {
		const { location, pathname } = closingTo;
		closingTo = null;
		if (pathname === url.pathname && helpLocation(url, undefined) !== location) {
			lastHelp = null;
			void goto(location, { shallow: true, replace: true, state: page.state });
			return;
		}
	}
	if (help) {
		lastHelp = { pathname: url.pathname, entries: history.length, help };
		return;
	}
	const lost =
		help === undefined &&
		page.shallow !== null &&
		lastHelp?.pathname === url.pathname &&
		lastHelp.entries === history.length &&
		url.searchParams.has(HELP_PARAM);
	if (lost) {
		void goto(`${url.pathname}${url.search}${url.hash}`, {
			shallow: true,
			replace: true,
			state: withHelp(lastHelp!.help)
		});
		return;
	}
	lastHelp = null;
}
