import { describe, expect, it, vi } from 'vitest';
import { createTestContext } from '$features/training/server/trainingPersistence.test-support.server';
import { handleUseCaseRequest } from '$lib/server/adapters/httpAdapter';
import { _getConfig } from './+server';

const USED = 'e6110000-0000-0000-0000-000000000601';
const UNUSED = 'e6110000-0000-0000-0000-000000000602';

function context(options?: Parameters<typeof createTestContext>[0]) {
	return createTestContext(options);
}

const get = (ctx: ReturnType<typeof context>) => handleUseCaseRequest(_getConfig, ctx, undefined, () => ctx);

describe('GET Training type usage', () => {
	it('answers with the counts the catalog computes', async () => {
		const ctx = context();
		vi.spyOn(ctx.trainingCatalog, 'countTypeRecords').mockResolvedValue({ [USED]: 2, [UNUSED]: 0 });

		expect(await get(ctx)).toEqual({ [USED]: 2, [UNUSED]: 0 });
	});

	it('denies a member who can only view Training', async () => {
		const ctx = context({
			auth: {
				role: 'member',
				isPrivileged: false,
				capabilityMap: {
					calendar: 'none',
					personnel: 'none',
					training: 'view',
					criticalTasks: 'none',
					onboarding: 'none',
					ratingScheme: 'none'
				}
			}
		});

		await expect(get(ctx)).rejects.toMatchObject({ status: 403 });
	});
});
