import { loadOrganizationRankCatalog } from '$features/personnel/index.server';
import {
	createTestContext as memoryTest,
	createWritePortsContext as memoryWrite,
	createQueryPortsContext as memoryQuery,
	withTrainingPersistence
} from '$features/training/server/trainingPersistence.test-support.server';
import {
	createInMemoryOnboardingCatalogPersistence,
	createInMemoryOnboardingWorkflowPersistence
} from './inMemoryOnboardingPersistence.test-support.server';
type Options = Parameters<typeof memoryTest>[0];
export function withOnboardingPersistence(options?: Options) {
	return {
		...withTrainingPersistence(options),
		onboardingCatalogFactory: createInMemoryOnboardingCatalogPersistence,
		onboardingWorkflowFactory: createInMemoryOnboardingWorkflowPersistence
	};
}
export function createTestContext(options?: Options) {
	const ctx = memoryTest(withOnboardingPersistence(options));
	return {
		...ctx,
		loadRankCatalog: () =>
			loadOrganizationRankCatalog({ auth: ctx.auth, audit: ctx.audit, rankCatalog: ctx.rankCatalog })
	};
}
export function createWritePortsContext(options?: Options) {
	const ctx = memoryWrite(withOnboardingPersistence(options));
	return {
		...ctx,
		loadRankCatalog: () =>
			loadOrganizationRankCatalog({ auth: ctx.auth, audit: ctx.audit, rankCatalog: ctx.rankCatalog })
	};
}
export function createQueryPortsContext(options?: Options) {
	const ctx = memoryQuery(withOnboardingPersistence(options));
	return {
		...ctx,
		loadRankCatalog: () => loadOrganizationRankCatalog({ auth: ctx.auth, rankCatalog: ctx.rankCatalog })
	};
}
export { createInMemoryDataStore } from '$lib/server/adapters/test-support/inMemoryRows';
export { createTestAuthContext } from '$lib/server/adapters/testContext.test-support';
export { createTestAuditPort } from '$lib/audit/inMemoryAuditPort.test-support';
export { createTestScopeEnforcementPort } from '$features/personnel/inMemoryPersonnelPorts.test-support.server';
