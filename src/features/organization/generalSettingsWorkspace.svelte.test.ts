import { describe, expect, it, vi } from 'vitest';
import { GeneralSettingsWorkspace } from './generalSettingsWorkspace.svelte';

describe('General settings reset submission lifetime', () => {
	it('does not submit a reset after its workspace is disposed before the form tick completes', async () => {
		const workspace = new GeneralSettingsWorkspace(() => null);
		const requestSubmit = vi.fn();
		workspace.requestSlugClear();
		const pending = workspace.confirmSlugAction({ requestSubmit } as unknown as HTMLFormElement);
		workspace.dispose();
		await pending;
		expect(requestSubmit).not.toHaveBeenCalled();

		const live = new GeneralSettingsWorkspace(() => null);
		const liveSubmit = vi.fn();
		live.requestSlugClear();
		await live.confirmSlugAction({ requestSubmit: liveSubmit } as unknown as HTMLFormElement);
		expect(liveSubmit).toHaveBeenCalledOnce();
	});
});
