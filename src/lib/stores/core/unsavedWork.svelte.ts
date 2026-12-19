import { beforeNavigate, goto, type BeforeNavigate } from '$app/navigation';
import { SvelteMap, SvelteURL } from 'svelte/reactivity';
import { staysOnPage } from '$lib/utils/staysOnPage';

type Departure = Pick<BeforeNavigate, 'from' | 'to' | 'type'>;
export type WorkState = 'clean' | 'dirty' | 'saving';
type Discard = { unchanged: () => boolean; commit: () => void };
export type Resume = (replace?: boolean, discard?: Discard) => void;
type Editor = {
	read: () => WorkState;
	prompt: (resume: Resume, gotoUrl?: URL) => void;
	onSaving: () => void;
	onBlocked: () => void;
	approved?: string;
};

const departures = new WeakMap<BeforeNavigate, { editors: Editor[]; blocked: boolean }>();

async function proceed(editors: Editor[], url: string | URL, options?: Parameters<typeof goto>[1]) {
	const href = typeof url === 'string' ? new SvelteURL(url, location.href).href : url.href;
	for (const editor of editors) editor.approved = href;
	try {
		await goto(url, options);
	} finally {
		for (const editor of editors) editor.approved = undefined;
	}
}

function ask(editors: Editor[], url: URL, type: BeforeNavigate['type'], delta?: number) {
	const approvals = new SvelteMap<Editor, Discard | undefined>();
	function resume(replace = false) {
		const saving = editors.find((editor) => editor.read() === 'saving');
		if (saving) return saving.onSaving();
		for (const [editor, discard] of approvals) {
			if (editor.read() !== 'dirty' || (discard && !discard.unchanged())) approvals.delete(editor);
		}
		const next = editors.find((editor) => editor.read() === 'dirty' && !approvals.has(editor));
		if (next) {
			return next.prompt(
				(replaceHistory, discard) => {
					approvals.set(next, discard);
					resume(replaceHistory);
				},
				type === 'goto' ? url : undefined
			);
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
		if (staysOnPage(navigation)) return;
		const attempt = departures.get(navigation) ?? { editors: [], blocked: false };
		departures.set(navigation, attempt);
		attempt.editors.push(editor);
		if (attempt.blocked || editor.read() === 'clean') return;
		attempt.blocked = true;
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
		queueMicrotask(() => ask(attempt.editors, url, navigation.type, delta));
	});
	return (href: string, options?: Parameters<typeof goto>[1]) => proceed([editor], href, options);
}
