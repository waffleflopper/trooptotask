import { createTestContext as createMemoryTestContext } from '$lib/server/adapters/testContext.test-support';
import { createUncheckedRatingSchemeStorage } from './inMemoryRatingSchemePersistence.test-support.server';

export function createTestContext(options?: Parameters<typeof createMemoryTestContext>[0]) {
	return createMemoryTestContext({
		...options,
		ratingSchemeFactory: createUncheckedRatingSchemeStorage
	});
}
