import { beforeNavigate, goto, type BeforeNavigate } from '$app/navigation';
import { SvelteMap, SvelteURL } from 'svelte/reactivity';
import { staysOnPage } from '$lib/utils/staysOnPage';

type Departure = Pick<BeforeNavigate, 'from' | 'to' | 'type'>;
export type WorkState = 'clean' | 'dirty' | 'saving';
type Discard = { unchanged: () => boolean; commit: () => void };
export type Resume = (replace?: boolean, discard?: Discard) => void;
type Editor = {
	read: () => WorkState;
	prompt: (resume: Resume) => void;
	onSaving: () => void;
	onBlocked: () => void;
	approved?: string;
};

const departures = new WeakMap<BeforeNavigate, Editor[]>();

async function proceed(editors: Editor[], url: string | URL, options?: Parameters<typeof goto>[1]) {
	const href = typeof url === 'string' ? new SvelteURL(url, location.href).href : url.href;
	for (const editor of editors) editor.approved = href;
	try {
		await goto(url, options);
	} finally {
		for (const editor of editors) editor.approved = undefined;
	}
}

function ask(editors: Editor[], url: URL, delta?: number) {
	const approvals = new SvelteMap<Editor, Discard | undefined>();
	function resume(replace = false) {
		const saving = editors.find((editor) => editor.read() === 'saving');
		if (saving) return saving.onSaving();
		for (const [editor, discard] of approvals) {
			if (editor.read() !== 'dirty' || (discard && !discard.unchanged())) approvals.delete(editor);
		}
		const next = editors.find((editor) => editor.read() === 'dirty' && !approvals.has(editor));
		if (next) {
			return next.prompt((replaceHistory, discard) => {
				approvals.set(next, discard);
				resume(replaceHistory);
			});
		}
		for (const discard of approvals.values()) discard?.commit();
		const approved = [...approvals.keys()];
		if (delta) {
			for (const editor of approved) editor.approved = url.href;
			history.go(delta);
		} else void proceed(approved, url, { replace });
	}
	resume();
}

export function onDeparture(observe: (event: Departure) => void) {
	beforeNavigate(({ from, to, type }) => observe({ from, to, type }));
}

export function protectNavigation(editor: Editor) {
	beforeNavigate((navigation) => {
		const allowed = editor.approved;
		editor.approved = undefined;
		if (allowed && navigation.to?.url.href === allowed) return;
		if (staysOnPage(navigation) || editor.read() === 'clean') return;
		const others = departures.get(navigation);
		if (others) {
			others.push(editor);
			return;
		}
		const editors = [editor];
		departures.set(navigation, editors);
		navigation.cancel();
		if (navigation.willUnload || !navigation.to) {
			if (navigation.type === 'link') {
				if (editor.read() === 'saving') editor.onSaving();
				else editor.onBlocked();
			}
			return;
		}
		const { url } = navigation.to;
		const delta = navigation.type === 'popstate' ? navigation.delta : undefined;
		queueMicrotask(() => ask(editors, url, delta));
	});
	return (href: string, options?: Parameters<typeof goto>[1]) => proceed([editor], href, options);
}
