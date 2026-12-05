import { describe, expect, it } from 'vitest';
import { createOrganizationLoadEventData, createReadyAppShellRouteData } from '../appShell.test-support';
import { load } from './+layout.server';
import { load as loadStep } from './[step]/+page.server';

describe('Organization setup routes', () => {
	it('returns 403 to a member even when every feature lane is configure', async () => {
		await expect(
			load({
				...createOrganizationLoadEventData(createReadyAppShellRouteData({ role: 'member' })),
				depends() {}
			} as never)
		).rejects.toMatchObject({ status: 403 });
	});

	it('rejects a slug outside the registry and identifies a valid feature step', async () => {
		await expect(loadStep({ params: { step: 'not-a-step' } } as never)).rejects.toMatchObject({ status: 404 });
		await expect(loadStep({ params: { step: 'events-and-taskings' } } as never)).resolves.toEqual({
			setupStepKey: 'eventsAndTaskings'
		});
	});
});
