import { IsMobile } from '$lib/hooks/is-mobile.svelte.js';
import { getContext, setContext } from 'svelte';
import { MediaQuery } from 'svelte/reactivity';
import { SIDEBAR_KEYBOARD_SHORTCUT } from './constants.js';

type Getter<T> = () => T;

/** Touch tablets start on the icon rail. `app.css` repeats this query, so the server's first paint agrees. */
export const TOUCH_TABLET_QUERY = '(pointer: coarse) and (width >= 48rem) and (width < 75rem) and (height > 31.25rem)';

export type SidebarStateProps = {
	open: Getter<boolean>;

	setOpen: (open: boolean) => void;
};

class SidebarState {
	readonly props: SidebarStateProps;
	open = $derived.by(() => this.props.open());
	openMobile = $state(false);
	setOpen: SidebarStateProps['setOpen'];
	#isMobile: IsMobile;
	#touchTablet = new MediaQuery(TOUCH_TABLET_QUERY);
	/** A toggle on a touch tablet lives only as long as the page. The saved choice belongs to wider screens. */
	#railExpanded = $state(false);
	state = $derived.by(() => ((this.#touchTablet.current ? this.#railExpanded : this.open) ? 'expanded' : 'collapsed'));

	constructor(props: SidebarStateProps) {
		this.setOpen = props.setOpen;
		this.#isMobile = new IsMobile();
		this.props = props;
	}

	get isMobile() {
		return this.#isMobile.current;
	}

	/** True until someone expands the rail, which is what lets CSS draw it before the query has been read. */
	get tabletRail() {
		return !this.#railExpanded;
	}

	handleShortcutKeydown = (e: KeyboardEvent) => {
		if (e.key === SIDEBAR_KEYBOARD_SHORTCUT && (e.metaKey || e.ctrlKey)) {
			e.preventDefault();
			this.toggle();
		}
	};

	setOpenMobile = (value: boolean) => {
		this.openMobile = value;
	};

	toggle = () => {
		if (this.#isMobile.current) this.openMobile = !this.openMobile;
		else if (this.#touchTablet.current) this.#railExpanded = !this.#railExpanded;
		else this.setOpen(!this.open);
	};
}

const SYMBOL_KEY = 'scn-sidebar';

export function setSidebar(props: SidebarStateProps): SidebarState {
	return setContext(Symbol.for(SYMBOL_KEY), new SidebarState(props));
}

export function useSidebar(): SidebarState {
	return getContext(Symbol.for(SYMBOL_KEY));
}
