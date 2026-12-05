export class PendingSave {
	pending = $state(false);

	async run(save: () => Promise<void>) {
		if (this.pending) return;
		this.pending = true;
		try {
			await save();
		} finally {
			this.pending = false;
		}
	}
}
