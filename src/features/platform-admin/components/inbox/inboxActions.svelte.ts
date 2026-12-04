import { applyAction } from '$app/forms';
import type { SubmitFunction } from '$app/forms';
import { redirectToSensitiveActionStepUp } from '$features/identity';
import { toastStore } from '$lib/stores/toast.svelte';
import { settleAction } from '$lib/utils/settleAction';

const SETUP_NOT_SENT = 'Approved, but the setup email could not be sent, so the person has not received a link.';
const CONFIRMATIONS: Record<string, string> = {
	resendSetup: 'A new setup link was sent.',
	rescindAccess: 'Access was rescinded.',
	askInviter: 'The inviter was notified. This item stays open until the address is fixed.'
};
const UNEXPECTED_ERROR = "The request didn't complete. Reload this item to see where it stands before trying again.";

export function createInboxActions(onSettled: (succeeded: boolean) => void) {
	let pending = $state<string | null>(null);
	let steppingUp = $state(false);
	let error = $state<string | null>(null);
	let notice = $state<string | null>(null);
	let confirmation = $state<string | null>(null);
	let run = 0;

	function enhanceFor(name: string): SubmitFunction {
		return ({ cancel, submitter }) => {
			if (pending) {
				cancel();
				return;
			}
			const mine = ++run;
			pending = name;
			error = null;
			notice = null;
			confirmation = null;
			return async ({ result }) => {
				if (mine !== run) return;
				if (result.type === 'failure' && redirectToSensitiveActionStepUp(result.data)) {
					steppingUp = true;
					return;
				}
				await settleAction(
					{ result, update: () => (result.type === 'redirect' ? applyAction(result) : Promise.resolve()) },
					{
						isCurrent: () => mine === run,
						settled: (refreshError) => {
							pending = null;
							if (result.type === 'redirect') return;
							if (result.type === 'failure') {
								const data = result.data as
									| { error?: unknown; emailSent?: unknown; notificationSent?: unknown }
									| undefined;
								const message = typeof data?.error === 'string' ? data.error : UNEXPECTED_ERROR;
								if (data?.emailSent === true || data?.notificationSent === true) notice = message;
								else error = message;
							} else if (result.type === 'error' || refreshError) error = UNEXPECTED_ERROR;
							else if (result.type === 'success') {
								const delivery = (result.data as { setupDeliveryStatus?: unknown } | undefined)?.setupDeliveryStatus;
								if (delivery === 'failed') notice = SETUP_NOT_SENT;
								const done = result.data as { action?: unknown; message?: unknown } | undefined;
								if (typeof done?.action === 'string') confirmation = CONFIRMATIONS[done.action] ?? null;
								else if (typeof done?.message === 'string') confirmation = done.message;
							}
							if (notice) toastStore.warning(notice, Number.POSITIVE_INFINITY);
							onSettled(result.type === 'success');
						},
						focus: () => [submitter]
					}
				);
			};
		};
	}

	return {
		enhanceFor,
		get pending() {
			return pending;
		},
		get steppingUp() {
			return steppingUp;
		},
		get error() {
			return error;
		},
		get notice() {
			return notice;
		},
		get confirmation() {
			return confirmation;
		},
		resumeAfterStepUp() {
			steppingUp = false;
			pending = null;
			error = 'Multi-factor verification was not completed. Try again when you are ready.';
		},
		dispose() {
			run++;
		}
	};
}
