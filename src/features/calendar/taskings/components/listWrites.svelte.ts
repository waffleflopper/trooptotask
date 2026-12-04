import { rejectedRequestMessage, settleOnlyWithinOrganizationLifetime } from '$lib/stores/core';
import { PendingSave } from '$lib/utils/pendingSave.svelte';

export class ListWrites {
	error = $state('');
	readonly saving = new PendingSave();
	#alive = true;

	stop() {
		this.#alive = false;
	}

	run<R>(request: () => Promise<R>, apply: (result: R) => void, failure: string, recover?: () => void) {
		return this.saving.run(async () => {
			this.error = '';
			try {
				apply(await settleOnlyWithinOrganizationLifetime(request(), () => this.#alive));
			} catch (error) {
				this.error = rejectedRequestMessage(error, failure);
				recover?.();
			}
		});
	}
}
