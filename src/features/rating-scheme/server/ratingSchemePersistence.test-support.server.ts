import { createTestContext as createMemoryTestContext } from '$lib/server/adapters/inMemory';
import { createUncheckedRatingSchemeStorage } from './inMemoryRatingSchemePersistence.server';

export function createTestContext(options?: Parameters<typeof createMemoryTestContext>[0]) {
	return createMemoryTestContext({
		...options,
		ratingSchemeFactory: createUncheckedRatingSchemeStorage
	});
}
