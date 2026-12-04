const dialogOpen = () => document.querySelector('[role="alertdialog"], [role="dialog"]') !== null;

export function focusAfterDialogCloses(find: () => HTMLElement | null): void {
	const focus = () => find()?.focus();
	if (!dialogOpen()) {
		queueMicrotask(focus);
		return;
	}
	const observer = new MutationObserver(() => {
		if (dialogOpen()) return;
		observer.disconnect();
		focus();
	});
	observer.observe(document.body, { childList: true, subtree: true });
}
