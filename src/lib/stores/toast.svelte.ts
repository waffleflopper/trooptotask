import { toast as sonnerToast, type ExternalToast } from 'svelte-sonner';
import { takeFreshErrorReference, type PendingErrorReference } from './errorReportLedger';

export type ToastId = string | number;

export interface ToastAction {
	label: string;
	onClick: () => void;
}

export const REPORTABLE_ERROR_TOAST_MS = 15_000;

export interface ErrorReportHandler {
	org: string | null;
	open(reference: PendingErrorReference): void;
}

let errorReportHandler: ErrorReportHandler | null = null;
const reportToasts = new Set<ToastId>();

export function registerErrorReportHandler(handler: ErrorReportHandler): () => void {
	errorReportHandler = handler;
	return () => {
		if (errorReportHandler !== handler) return;
		errorReportHandler = null;
		for (const id of reportToasts) sonnerToast.dismiss(id);
		reportToasts.clear();
	};
}

export interface PersistentToast {
	id: ToastId;
	message: string;
	action: ToastAction;
	dismissLabel: string;
}

function keepToastOpen(event: Event): void {
	event.preventDefault();
}

class ToastStore {
	#options(duration: number, action?: ToastAction, description?: string): ExternalToast {
		return {
			duration,
			action,
			description
		};
	}

	success(message: string, duration?: number, action?: ToastAction, description?: string): ToastId {
		return sonnerToast.success(message, this.#options(duration ?? 4000, action, description));
	}

	undoable(message: string, undo: () => void, commit: () => void, duration = 10_000): ToastId {
		let settled = false;
		const settle = (run: () => void) => () => {
			if (settled) return;
			settled = true;
			run();
		};
		return sonnerToast.success(message, {
			duration,
			action: { label: 'Undo', onClick: settle(undo) },
			onAutoClose: settle(commit),
			onDismiss: settle(commit)
		});
	}

	error(message: string, duration?: number, action?: ToastAction, description?: string): ToastId {
		const handler = errorReportHandler;
		const reference = !action && handler ? takeFreshErrorReference(handler.org) : null;
		if (handler && reference) {
			// Sonner reports a swipe, close or expiry here, but not the action's own click.
			const forget = () => void reportToasts.delete(id);
			const id = sonnerToast.error(message, {
				...this.#options(
					Math.max(duration ?? 6000, REPORTABLE_ERROR_TOAST_MS),
					{
						label: 'Report error',
						onClick: () => {
							forget();
							handler.open(reference);
						}
					},
					description
				),
				onDismiss: forget,
				onAutoClose: forget
			});
			reportToasts.add(id);
			return id;
		}
		return sonnerToast.error(message, this.#options(duration ?? 6000, action, description));
	}

	unconfirmed(message: string): ToastId {
		return sonnerToast.error(
			message,
			this.#options(REPORTABLE_ERROR_TOAST_MS, { label: 'Reload', onClick: () => location.reload() })
		);
	}

	warning(message: string, duration?: number, action?: ToastAction, description?: string): ToastId {
		return sonnerToast.warning(message, this.#options(duration ?? 4000, action, description));
	}

	info(message: string, duration?: number, action?: ToastAction, description?: string): ToastId {
		return sonnerToast.info(message, this.#options(duration ?? 4000, action, description));
	}

	persistent({ id, message, action, dismissLabel }: PersistentToast): ToastId {
		return sonnerToast(message, {
			id,
			duration: Infinity,
			position: 'top-center',
			closeButton: false,
			action: {
				label: action.label,
				onClick: (event) => {
					keepToastOpen(event);
					action.onClick();
				}
			},
			cancel: { label: dismissLabel, onClick: () => {} }
		});
	}

	dismiss(id?: ToastId): ToastId | undefined {
		return sonnerToast.dismiss(id);
	}
}

export const toastStore = new ToastStore();
