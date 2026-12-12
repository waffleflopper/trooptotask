import type { createRequestOrganizationExportContext } from './exportRequestContexts.server';
import { createScopedTestStores, type InMemoryDataStore } from './test-support/inMemoryRows';
import type { FixtureRowStore } from './test-support/inMemoryRows.types';
import {
	createInMemoryCalendarAssignmentReplacementPort,
	createInMemoryCalendarAvailabilityRemovalPort,
	createTestCalendarPersistence,
	type CalendarTestOptions
} from '$features/calendar/inMemoryCalendarPorts.test-support.server';
import type {
	CriticalTaskCompletionPersistence,
	CriticalTaskLibraryPersistence,
	CriticalTasksReadModelPort
} from '$features/critical-tasks/contracts';
import {
	unavailableCriticalTaskCompletions,
	unavailableCriticalTaskLibrary,
	unavailableCriticalTasksReadModel
} from '$features/critical-tasks/server/inMemoryCriticalTasksPorts.test-support.server';
import { createTestDataExportLifecycleWriter } from '$features/data-export/inMemoryDataExport.test-support.server';
import type { FeedbackExportRow } from '$features/feedback/index.server';
import type { SensitiveActionDecision } from '$features/identity/contracts';
import { createTestSensitiveActionAuthorizer } from '$features/identity/inMemorySensitiveActionAuthorizer.test-support.server';
import {
	createTestNotificationPort,
	unavailableNotificationStore
} from '$features/notifications/inMemoryNotifications.test-support.server';
import type {
	OnboardingInactiveStepRemovalPort,
	OnboardingLifecycleTransitionPort,
	OnboardingNoteAppendPort,
	OnboardingPacketCreationPort,
	OnboardingReconciliationPort
} from '$features/onboarding/contracts';
import {
	createInMemoryOnboardingCalendarMarkersPort,
	createTestOnboardingPersistence,
	unavailableOnboardingInactiveStepRemoval,
	unavailableOnboardingLifecycleTransition,
	unavailableOnboardingNoteAppend,
	unavailableOnboardingPacketCreation,
	unavailableOnboardingReconciliation,
	type OnboardingTestOptions
} from '$features/onboarding/server/inMemoryOnboardingPorts.test-support.server';
import type { OrganizationRawExportReader } from '$features/organization/contracts';
import {
	createInMemoryOrganizationPolicyWritePort,
	createInMemoryOrganizationSettingsReader,
	createInMemoryOrganizationUnitCountsPort
} from '$features/organization/inMemoryOrganizationPorts.test-support.server';
import type { PersonnelDeletionReferencesPort, PersonnelScopeEnforcement } from '$features/personnel/contracts';
import { createInMemoryPersonnelArtifactWritePort } from '$features/personnel/inMemoryPersonnelArtifacts.test-support.server';
import {
	createInMemoryPersonnelAwardAcknowledgementPort,
	createInMemoryPersonnelCalendarRosterPort,
	createInMemoryPersonnelCriticalTasksRosterPort,
	createInMemoryPersonnelLifecycleCommands,
	createInMemoryPersonnelOnboardingRosterPort,
	createInMemoryPersonnelOrganizationExportPort,
	createInMemoryPersonnelRatingSchemeRosterPort,
	createInMemoryPersonnelTrainingRosterPort,
	createTestPersonnelPersistence,
	createTestScopeEnforcementPort
} from '$features/personnel/inMemoryPersonnelPorts.test-support.server';
import type { RatingSchemePersistence } from '$features/rating-scheme/contracts';
import {
	createInMemoryRatingSchemeDuePort,
	unavailableRatingScheme
} from '$features/rating-scheme/server/inMemoryRatingSchemePorts.test-support.server';
import {
	createInMemoryTrainingOnboardingReferencesPort,
	createTestTrainingPersistence,
	type TrainingTestOptions
} from '$features/training/server/inMemoryTrainingPorts.test-support.server';
import type { FeatureKey } from '$lib/access/featureSwitches';
import type { CapabilityMap, OrganizationAccessGrant, ScopeSet } from '$lib/access/memberAccessShape';
import { createTestAuditPort } from '$lib/audit/inMemoryAuditPort.test-support';
import { createTestStoragePort } from '$lib/storage/test-support/inMemoryStorage';

const FULL_CAPABILITY_MAP: CapabilityMap = {
	calendar: 'configure',
	personnel: 'configure',
	training: 'configure',
	criticalTasks: 'configure',
	onboarding: 'configure',
	ratingScheme: 'configure'
};

type TestAuthContextOverrides = Partial<OrganizationAccessGrant> & Record<string, unknown>;

type TestContextOptions = OnboardingTestOptions &
	TrainingTestOptions &
	CalendarTestOptions & {
		auth?: Parameters<typeof createTestAuthContext>[0];
		disabledFeatures?: FeatureKey[];
		ratingSchemeFactory?: (rawStore: FixtureRowStore, orgId: string) => RatingSchemePersistence;
		deletionReferences?: PersonnelDeletionReferencesPort;
		criticalTaskLibraryFactory?: (rawStore: InMemoryDataStore, orgId: string) => CriticalTaskLibraryPersistence;
		criticalTaskCompletionsFactory?: (rawStore: FixtureRowStore, orgId: string) => CriticalTaskCompletionPersistence;
		criticalTasksReadModelFactory?: (
			rawStore: FixtureRowStore,
			criticalTaskLibrary: CriticalTaskLibraryPersistence,
			criticalTaskCompletions: CriticalTaskCompletionPersistence
		) => CriticalTasksReadModelPort;
		onboardingReconciliation?: OnboardingReconciliationPort;
		onboardingNoteAppend?: OnboardingNoteAppendPort;
		onboardingLifecycleTransition?: OnboardingLifecycleTransitionPort;
		onboardingInactiveStepRemoval?: OnboardingInactiveStepRemovalPort;
		onboardingPacketCreation?: OnboardingPacketCreationPort;
	};

export function createTestAuthContext(overrides?: TestAuthContextOverrides): OrganizationAccessGrant {
	const defaults: OrganizationAccessGrant = {
		userId: 'test-user',
		orgId: 'test-org',
		role: 'owner',
		isPrivileged: true,
		canManageMembers: true,
		capabilityMap: FULL_CAPABILITY_MAP,
		scopeSet: { kind: 'organization' } satisfies ScopeSet
	};

	return { ...defaults, ...overrides };
}

export function createTestOrganizationArchiveReaders(rawStore: Pick<FixtureRowStore, 'findMany'>, orgId: string) {
	return {
		calendar: {
			async listRows(table) {
				const rows = await rawStore.findMany<Record<string, unknown>>(table, orgId);
				if (table !== 'status_types') return rows;
				const fields = new Set([
					'id',
					'organization_id',
					'name',
					'color',
					'text_color',
					'short_label',
					'roster_effect',
					'sort_order',
					'created_at'
				]);
				return rows.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => fields.has(key))));
			}
		},
		training: { listRows: (table) => rawStore.findMany<Record<string, unknown>>(table, orgId) },
		onboarding: { listRows: (table) => rawStore.findMany<Record<string, unknown>>(table, orgId) },
		personnel: { listRows: (table) => rawStore.findMany<Record<string, unknown>>(table, orgId) },
		identity: { listRows: (table) => rawStore.findMany<Record<string, unknown>>(table, orgId) },
		criticalTasks: { listRows: (table) => rawStore.findMany<Record<string, unknown>>(table, orgId) },
		dashboard: { listRows: () => rawStore.findMany<Record<string, unknown>>('dashboard_configs', orgId) },
		ratingScheme: {
			listRows: () =>
				rawStore.findMany<Record<string, unknown>>('rating_scheme_entries', orgId, undefined, {
					orderBy: [{ column: 'id', ascending: true }]
				})
		},
		dataExport: { listRows: () => rawStore.findMany<Record<string, unknown>>('data_exports', orgId) },
		audit: { listRows: () => rawStore.findMany<Record<string, unknown>>('audit_logs', orgId) }
	} satisfies ReturnType<typeof createRequestOrganizationExportContext>['archiveReaders'];
}

export function createTestContext(
	overrides?: TestContextOptions & {
		scope?: Partial<PersonnelScopeEnforcement>;

		sensitiveActionDecision?: Partial<SensitiveActionDecision>;
	}
) {
	const auth = createTestAuthContext(overrides?.auth);
	const scope = createTestScopeEnforcementPort(overrides?.scope);
	const { store, rawStore } = createScopedTestStores(auth);
	const auditPort = createTestAuditPort();
	const notificationPort = createTestNotificationPort();
	const storagePort = createTestStoragePort();
	const sensitiveActionAuthorizer = createTestSensitiveActionAuthorizer(overrides?.sensitiveActionDecision);
	const organizationSettings = createInMemoryOrganizationSettingsReader(rawStore);
	const criticalTaskLibrary =
		overrides?.criticalTaskLibraryFactory?.(rawStore, auth.orgId) ?? unavailableCriticalTaskLibrary();
	const criticalTaskCompletions =
		overrides?.criticalTaskCompletionsFactory?.(rawStore, auth.orgId) ?? unavailableCriticalTaskCompletions();
	const criticalTasksReadModel =
		overrides?.criticalTasksReadModelFactory?.(rawStore, criticalTaskLibrary, criticalTaskCompletions) ??
		unavailableCriticalTasksReadModel();
	const ratingScheme = overrides?.ratingSchemeFactory?.(rawStore, auth.orgId) ?? unavailableRatingScheme();
	return {
		...createTestCalendarPersistence(rawStore, store, auth, overrides),
		...createTestTrainingPersistence(store, auth.orgId, overrides),
		...createTestOnboardingPersistence(rawStore, auth.orgId, overrides),
		...createTestPersonnelPersistence(rawStore, store, auth),
		store,
		rawStore,
		auth,
		scope,
		audit: auditPort,
		calendarAssignmentReplacement: createInMemoryCalendarAssignmentReplacementPort(rawStore),
		deletionReferences: overrides?.deletionReferences ?? {
			find: async () => ({ taskingTitles: [], hiddenTaskings: 0 })
		},
		availabilityRemoval: createInMemoryCalendarAvailabilityRemovalPort(rawStore, store, auth.orgId),
		organizationSettings,
		contributorLabels: (userIds: string[]) => organizationSettings.findMemberLabels(auth.orgId, userIds),
		organizationPolicyWrite: createInMemoryOrganizationPolicyWritePort(rawStore, auditPort),
		onboardingReconciliation: overrides?.onboardingReconciliation ?? unavailableOnboardingReconciliation(),
		onboardingNoteAppend: overrides?.onboardingNoteAppend ?? unavailableOnboardingNoteAppend(),
		onboardingLifecycleTransition:
			overrides?.onboardingLifecycleTransition ?? unavailableOnboardingLifecycleTransition(),
		onboardingInactiveStepRemoval:
			overrides?.onboardingInactiveStepRemoval ?? unavailableOnboardingInactiveStepRemoval(),
		onboardingPacketCreation: overrides?.onboardingPacketCreation ?? unavailableOnboardingPacketCreation(),
		auditPort,

		notifications: notificationPort,
		notificationSelf: { auth, audit: auditPort, store: unavailableNotificationStore() },
		feedbackExport: {
			async listRows(_orgId: string): Promise<FeedbackExportRow[]> {
				throw new Error('Bind the owned Feedback export provider in this test context');
			}
		},
		notificationPort,
		storage: storagePort,
		storagePort,
		sensitiveActionAuthorizer,
		criticalTasksReadModel,
		criticalTaskLibrary,
		criticalTaskCompletions,
		ratingScheme,
		unitCounts: createInMemoryOrganizationUnitCountsPort(rawStore, auth.orgId, ratingScheme),
		personnelAwardAcknowledgement: createInMemoryPersonnelAwardAcknowledgementPort(rawStore),
		ratingSchemeDue: createInMemoryRatingSchemeDuePort(rawStore),
		personnelArtifactWrites: createInMemoryPersonnelArtifactWritePort(rawStore, storagePort),
		personnelLifecycle: createInMemoryPersonnelLifecycleCommands(rawStore, auth),
		signInRosterExport: {
			listRows: () => rawStore.findMany<Record<string, unknown>>('sign_in_rosters', auth.orgId)
		},
		archiveReaders: createTestOrganizationArchiveReaders(rawStore, auth.orgId),
		exportLifecycle: createTestDataExportLifecycleWriter(rawStore, auth.orgId),
		personnelOrganizationExport: createInMemoryPersonnelOrganizationExportPort(rawStore),
		organizationRawExport: {
			listRows: (orgId, table) => rawStore.findMany<Record<string, unknown>>(table, orgId)
		} satisfies OrganizationRawExportReader,
		personnelTrainingRoster: createInMemoryPersonnelTrainingRosterPort(rawStore),
		personnelCriticalTasksRoster: createInMemoryPersonnelCriticalTasksRosterPort(rawStore),
		personnelRatingSchemeRoster: createInMemoryPersonnelRatingSchemeRosterPort(rawStore),
		personnelCalendarRoster: createInMemoryPersonnelCalendarRosterPort(rawStore),
		personnelOnboardingRoster: createInMemoryPersonnelOnboardingRosterPort(rawStore),
		trainingOnboardingReferences: createInMemoryTrainingOnboardingReferencesPort(rawStore),
		onboardingCalendarMarkers: createInMemoryOnboardingCalendarMarkersPort(rawStore, auth),
		disabledFeatures: overrides?.disabledFeatures ?? []
	};
}

export function createWritePortsContext(options?: TestContextOptions) {
	const auth = createTestAuthContext(options?.auth);
	const { store, rawStore } = createScopedTestStores(auth);
	const criticalTaskLibrary =
		options?.criticalTaskLibraryFactory?.(rawStore, auth.orgId) ?? unavailableCriticalTaskLibrary();
	const criticalTaskCompletions =
		options?.criticalTaskCompletionsFactory?.(rawStore, auth.orgId) ?? unavailableCriticalTaskCompletions();
	const criticalTasksReadModel =
		options?.criticalTasksReadModelFactory?.(rawStore, criticalTaskLibrary, criticalTaskCompletions) ??
		unavailableCriticalTasksReadModel();
	const storagePort = createTestStoragePort();
	return {
		...createTestCalendarPersistence(rawStore, store, auth, options),
		...createTestTrainingPersistence(store, auth.orgId, options),
		...createTestOnboardingPersistence(rawStore, auth.orgId, options),
		...createTestPersonnelPersistence(rawStore, store, auth),
		store,
		rawStore,
		auth,
		disabledFeatures: options?.disabledFeatures ?? [],
		audit: createTestAuditPort(),
		organizationSettings: createInMemoryOrganizationSettingsReader(rawStore),
		calendarAssignmentReplacement: createInMemoryCalendarAssignmentReplacementPort(rawStore),
		availabilityRemoval: createInMemoryCalendarAvailabilityRemovalPort(rawStore, store, auth.orgId),
		onboardingReconciliation: options?.onboardingReconciliation ?? unavailableOnboardingReconciliation(),
		onboardingNoteAppend: options?.onboardingNoteAppend ?? unavailableOnboardingNoteAppend(),
		onboardingLifecycleTransition: options?.onboardingLifecycleTransition ?? unavailableOnboardingLifecycleTransition(),
		onboardingInactiveStepRemoval: options?.onboardingInactiveStepRemoval ?? unavailableOnboardingInactiveStepRemoval(),
		onboardingPacketCreation: options?.onboardingPacketCreation ?? unavailableOnboardingPacketCreation(),

		criticalTasksReadModel,
		criticalTaskLibrary,
		criticalTaskCompletions,
		ratingScheme: options?.ratingSchemeFactory?.(rawStore, auth.orgId) ?? unavailableRatingScheme(),
		personnelArtifactWrites: createInMemoryPersonnelArtifactWritePort(rawStore, storagePort),
		personnelLifecycle: createInMemoryPersonnelLifecycleCommands(rawStore, auth),
		personnelTrainingRoster: createInMemoryPersonnelTrainingRosterPort(rawStore),
		personnelCriticalTasksRoster: createInMemoryPersonnelCriticalTasksRosterPort(rawStore),
		personnelRatingSchemeRoster: createInMemoryPersonnelRatingSchemeRosterPort(rawStore),
		personnelCalendarRoster: createInMemoryPersonnelCalendarRosterPort(rawStore),
		personnelOnboardingRoster: createInMemoryPersonnelOnboardingRosterPort(rawStore),
		trainingOnboardingReferences: createInMemoryTrainingOnboardingReferencesPort(rawStore)
	};
}

export function createWriteWithNotificationsPortsContext(options?: TestContextOptions) {
	const auth = createTestAuthContext(options?.auth);
	const { store, rawStore } = createScopedTestStores(auth);
	const criticalTaskLibrary =
		options?.criticalTaskLibraryFactory?.(rawStore, auth.orgId) ?? unavailableCriticalTaskLibrary();
	const criticalTaskCompletions =
		options?.criticalTaskCompletionsFactory?.(rawStore, auth.orgId) ?? unavailableCriticalTaskCompletions();
	const criticalTasksReadModel =
		options?.criticalTasksReadModelFactory?.(rawStore, criticalTaskLibrary, criticalTaskCompletions) ??
		unavailableCriticalTasksReadModel();
	const storagePort = createTestStoragePort();
	return {
		...createTestCalendarPersistence(rawStore, store, auth, options),
		...createTestTrainingPersistence(store, auth.orgId, options),
		...createTestOnboardingPersistence(rawStore, auth.orgId, options),
		...createTestPersonnelPersistence(rawStore, store, auth),
		store,
		rawStore,
		auth,
		disabledFeatures: options?.disabledFeatures ?? [],
		audit: createTestAuditPort(),
		calendarAssignmentReplacement: createInMemoryCalendarAssignmentReplacementPort(rawStore),
		availabilityRemoval: createInMemoryCalendarAvailabilityRemovalPort(rawStore, store, auth.orgId),
		onboardingReconciliation: options?.onboardingReconciliation ?? unavailableOnboardingReconciliation(),
		onboardingNoteAppend: options?.onboardingNoteAppend ?? unavailableOnboardingNoteAppend(),
		onboardingLifecycleTransition: options?.onboardingLifecycleTransition ?? unavailableOnboardingLifecycleTransition(),
		onboardingInactiveStepRemoval: options?.onboardingInactiveStepRemoval ?? unavailableOnboardingInactiveStepRemoval(),
		onboardingPacketCreation: options?.onboardingPacketCreation ?? unavailableOnboardingPacketCreation(),

		notifications: createTestNotificationPort(),
		criticalTasksReadModel,
		criticalTaskLibrary,
		criticalTaskCompletions,
		ratingScheme: options?.ratingSchemeFactory?.(rawStore, auth.orgId) ?? unavailableRatingScheme(),
		personnelArtifactWrites: createInMemoryPersonnelArtifactWritePort(rawStore, storagePort),
		personnelLifecycle: createInMemoryPersonnelLifecycleCommands(rawStore, auth),
		personnelTrainingRoster: createInMemoryPersonnelTrainingRosterPort(rawStore),
		personnelCriticalTasksRoster: createInMemoryPersonnelCriticalTasksRosterPort(rawStore),
		personnelRatingSchemeRoster: createInMemoryPersonnelRatingSchemeRosterPort(rawStore),
		personnelCalendarRoster: createInMemoryPersonnelCalendarRosterPort(rawStore),
		personnelOnboardingRoster: createInMemoryPersonnelOnboardingRosterPort(rawStore),
		trainingOnboardingReferences: createInMemoryTrainingOnboardingReferencesPort(rawStore)
	};
}

export function createUserWritePortsContext(options?: { auth?: Parameters<typeof createTestAuthContext>[0] }) {
	const auth = createTestAuthContext(options?.auth);
	const { store, rawStore } = createScopedTestStores(auth);
	return {
		...createTestPersonnelPersistence(rawStore, store, auth),
		store,
		auth,
		audit: createTestAuditPort()
	};
}

export function createQueryPortsContext(options?: TestContextOptions) {
	const auth = createTestAuthContext(options?.auth);
	const { store, rawStore } = createScopedTestStores(auth);
	const criticalTaskLibrary =
		options?.criticalTaskLibraryFactory?.(rawStore, auth.orgId) ?? unavailableCriticalTaskLibrary();
	const criticalTaskCompletions =
		options?.criticalTaskCompletionsFactory?.(rawStore, auth.orgId) ?? unavailableCriticalTaskCompletions();
	const criticalTasksReadModel =
		options?.criticalTasksReadModelFactory?.(rawStore, criticalTaskLibrary, criticalTaskCompletions) ??
		unavailableCriticalTasksReadModel();
	return {
		...createTestCalendarPersistence(rawStore, store, auth, options),
		...createTestTrainingPersistence(store, auth.orgId, options),
		...createTestOnboardingPersistence(rawStore, auth.orgId, options),
		...createTestPersonnelPersistence(rawStore, store, auth),
		store,
		auth,
		disabledFeatures: options?.disabledFeatures ?? [],
		organizationSettings: createInMemoryOrganizationSettingsReader(rawStore),
		criticalTasksReadModel,
		criticalTaskLibrary,
		criticalTaskCompletions,
		ratingScheme: options?.ratingSchemeFactory?.(rawStore, auth.orgId) ?? unavailableRatingScheme(),
		personnelAwardAcknowledgement: createInMemoryPersonnelAwardAcknowledgementPort(rawStore),
		ratingSchemeDue: createInMemoryRatingSchemeDuePort(rawStore),
		personnelTrainingRoster: createInMemoryPersonnelTrainingRosterPort(rawStore),
		personnelCriticalTasksRoster: createInMemoryPersonnelCriticalTasksRosterPort(rawStore),
		personnelRatingSchemeRoster: createInMemoryPersonnelRatingSchemeRosterPort(rawStore),
		personnelCalendarRoster: createInMemoryPersonnelCalendarRosterPort(rawStore),
		personnelOnboardingRoster: createInMemoryPersonnelOnboardingRosterPort(rawStore),
		trainingOnboardingReferences: createInMemoryTrainingOnboardingReferencesPort(rawStore),
		onboardingCalendarMarkers: createInMemoryOnboardingCalendarMarkersPort(rawStore, auth)
	};
}

export function createQueryWithRawStorePortsContext(options?: TestContextOptions) {
	const auth = createTestAuthContext(options?.auth);
	const { store, rawStore } = createScopedTestStores(auth);
	const criticalTaskLibrary =
		options?.criticalTaskLibraryFactory?.(rawStore, auth.orgId) ?? unavailableCriticalTaskLibrary();
	const criticalTaskCompletions =
		options?.criticalTaskCompletionsFactory?.(rawStore, auth.orgId) ?? unavailableCriticalTaskCompletions();
	const criticalTasksReadModel =
		options?.criticalTasksReadModelFactory?.(rawStore, criticalTaskLibrary, criticalTaskCompletions) ??
		unavailableCriticalTasksReadModel();
	return {
		...createTestCalendarPersistence(rawStore, store, auth, options),
		...createTestTrainingPersistence(store, auth.orgId, options),
		...createTestOnboardingPersistence(rawStore, auth.orgId, options),
		...createTestPersonnelPersistence(rawStore, store, auth),
		store,
		auth,
		rawStore,
		disabledFeatures: options?.disabledFeatures ?? [],
		organizationSettings: createInMemoryOrganizationSettingsReader(rawStore),
		criticalTasksReadModel,
		criticalTaskLibrary,
		criticalTaskCompletions,
		ratingScheme: options?.ratingSchemeFactory?.(rawStore, auth.orgId) ?? unavailableRatingScheme(),
		personnelAwardAcknowledgement: createInMemoryPersonnelAwardAcknowledgementPort(rawStore),
		ratingSchemeDue: createInMemoryRatingSchemeDuePort(rawStore),
		personnelTrainingRoster: createInMemoryPersonnelTrainingRosterPort(rawStore),
		personnelCriticalTasksRoster: createInMemoryPersonnelCriticalTasksRosterPort(rawStore),
		personnelRatingSchemeRoster: createInMemoryPersonnelRatingSchemeRosterPort(rawStore),
		personnelCalendarRoster: createInMemoryPersonnelCalendarRosterPort(rawStore),
		personnelOnboardingRoster: createInMemoryPersonnelOnboardingRosterPort(rawStore),
		trainingOnboardingReferences: createInMemoryTrainingOnboardingReferencesPort(rawStore)
	};
}
