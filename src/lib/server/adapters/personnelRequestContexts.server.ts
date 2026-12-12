import { createSupabaseStorageAdapter } from '../supabaseStorage';
import type { AdmittedOrganizationRequest } from './admission.server';
import { createRequestAvailabilityContext } from './calendarRequestContexts.server';
import { createRequestNotificationDelivery } from './notificationRequestContexts.server';
import {
	createSupabaseCalendarAssignmentReader,
	createSupabaseCalendarCatalogPersistence,
	createSupabaseCalendarDeletionReferences,
	createSupabaseRosterPresenceSignals
} from '$features/calendar/index.server';
import {
	createSupabaseCriticalTaskCompletionPersistence,
	createSupabaseCriticalTaskLibraryPersistence,
	createSupabaseCriticalTaskRosterSignals
} from '$features/critical-tasks/index.server';
import { createSupabaseOnboardingWorkflowPersistence } from '$features/onboarding/index.server';
import {
	createSupabaseOrganizationSettingsReader,
	loadPersonnelDocumentStorageCapBytes
} from '$features/organization/index.server';
import type { PersonnelRecordPersistence } from '$features/personnel/contracts';
import {
	createSupabaseGroupPersistence,
	createSupabasePersonnelArtifactReadPersistence,
	createSupabasePersonnelArtifactWritePort,
	createSupabasePersonnelAwardAcknowledgementPort,
	createSupabasePersonnelLifecycleCommands,
	createSupabasePersonnelRecordPersistence,
	createSupabasePersonnelRosterReader,
	createSupabasePersonnelSheetPersistence,
	createSupabasePersonnelWorkbookHistoryReader,
	createSupabaseRankCatalogPersistence,
	createSupabaseRosterCounselingSignals,
	createSupabaseRosterFollowUpSignals,
	createSupabaseRosterSignalSlices,
	createSupabaseSelfPinPersistence,
	loadOrganizationRankCatalog,
	resolveSignalAccess,
	type LeaderNoteContext,
	type PersonnelArtifactsContext,
	type PersonnelLogBatchContext,
	type RosterSignalSources
} from '$features/personnel/index.server';
import {
	createSupabaseRatingSchemePersistence,
	createSupabaseRatingSchemeRosterSignals
} from '$features/rating-scheme/index.server';
import {
	createSupabaseTrainingCatalogPersistence,
	createSupabaseTrainingCompletionPersistence,
	createSupabaseTrainingRosterSignals
} from '$features/training/index.server';
import { getAdminClient } from '$lib/server/supabase';
import { SENSITIVE_FILE_BUCKET } from '$lib/storage/sensitiveFiles';

export function createRequestPersonnelArtifactsContext(
	request: AdmittedOrganizationRequest
): PersonnelArtifactsContext {
	return createPersonnelArtifactDeliveryContext({
		...request,
		organizationPersonnel: createSupabasePersonnelRecordPersistence(request.supabase, request.auth.orgId),
		personnelArtifactWrites: createSupabasePersonnelArtifactWritePort(request.supabase, getAdminClient),
		artifactReads: createSupabasePersonnelArtifactReadPersistence(request.supabase, request.auth.orgId),
		organizationSettings: createSupabaseOrganizationSettingsReader(request.supabase),
		storage: createSupabaseStorageAdapter(request.supabase)
	});
}

export function createPersonnelArtifactDeliveryContext(
	request: Pick<AdmittedOrganizationRequest, 'auth' | 'audit' | 'scope'> & {
		organizationPersonnel: Pick<PersonnelRecordPersistence, 'findGroupReference'>;
		personnelArtifactWrites: ReturnType<typeof createSupabasePersonnelArtifactWritePort>;
		artifactReads: ReturnType<typeof createSupabasePersonnelArtifactReadPersistence>;
		organizationSettings: Pick<
			ReturnType<typeof createSupabaseOrganizationSettingsReader>,
			'findStorageCapBytes' | 'findMemberLabels'
		>;
		storage: Pick<ReturnType<typeof createSupabaseStorageAdapter>, 'createSignedUrl'>;
	}
): PersonnelArtifactsContext {
	const orgId = request.auth.orgId;
	const artifactWrites = request.personnelArtifactWrites;
	const organizationSettings = request.organizationSettings;
	const storage = request.storage;
	return {
		actor: request.auth,
		scope: request.scope,
		audit: request.audit,
		persistence: {
			async findPersonnelGroup(personnelId) {
				const row = await request.organizationPersonnel.findGroupReference(personnelId);
				return row?.groupId;
			},
			listCounselingRecords: request.artifactReads.listCounselingRecords,
			countActiveCounselingRecords: request.artifactReads.countActiveCounselingRecords,
			listActiveCounselingDates: request.artifactReads.listActiveCounselingDates,
			findCounseling: request.artifactReads.findCounseling,
			listDocuments: request.artifactReads.listDocuments,
			summarizeActiveDocuments: request.artifactReads.summarizeActiveDocuments,
			listFollowUps: request.artifactReads.listFollowUps,
			listOpenFollowUps: request.artifactReads.listOpenFollowUps,
			findDocument: request.artifactReads.findDocument
		},
		writerFor(personnelId) {
			return artifactWrites.forPerson(request.auth, personnelId);
		},
		contributorLabels: (userIds) => organizationSettings.findMemberLabels(orgId, userIds),
		documentStorageCapBytes: () => loadPersonnelDocumentStorageCapBytes(organizationSettings, orgId),
		createDocumentSignedUrl: (filePath, expiresInSeconds) =>
			storage.createSignedUrl('personnel-documents', filePath, expiresInSeconds),
		createCounselingSignedUrl: (filePath, expiresInSeconds) =>
			storage.createSignedUrl(SENSITIVE_FILE_BUCKET, filePath, expiresInSeconds)
	};
}

export function createRequestPersonnelLeaderNoteContext(request: AdmittedOrganizationRequest): LeaderNoteContext {
	return createPersonnelLeaderNoteDeliveryContext({
		...request,
		organizationSettings: createSupabaseOrganizationSettingsReader(request.supabase),
		organizationPersonnel: createSupabasePersonnelRecordPersistence(request.supabase, request.auth.orgId),
		personnelArtifactWrites: createSupabasePersonnelArtifactWritePort(request.supabase, getAdminClient),
		artifactReads: createSupabasePersonnelArtifactReadPersistence(request.supabase, request.auth.orgId)
	});
}

export function createPersonnelLeaderNoteDeliveryContext(
	request: Pick<AdmittedOrganizationRequest, 'auth' | 'audit' | 'scope'> & {
		organizationPersonnel: Pick<PersonnelRecordPersistence, 'findGroupReference'>;
		organizationSettings: Pick<ReturnType<typeof createSupabaseOrganizationSettingsReader>, 'findMemberLabels'>;
		personnelArtifactWrites: ReturnType<typeof createSupabasePersonnelArtifactWritePort>;
		artifactReads: ReturnType<typeof createSupabasePersonnelArtifactReadPersistence>;
	}
): LeaderNoteContext {
	const artifactWrites = request.personnelArtifactWrites;
	const orgId = request.auth.orgId;
	const writerFor = (personnelId: string) => artifactWrites.forPerson(request.auth, personnelId);
	return {
		actor: request.auth,
		scope: request.scope,
		audit: request.audit,
		persistence: {
			async findPersonnelGroup(personnelId) {
				const row = await request.organizationPersonnel.findGroupReference(personnelId);
				return row?.groupId;
			},
			listPage: request.artifactReads.listLeaderNotePage,
			countActive: request.artifactReads.countActiveLeaderNotes,
			async find(personnelId, noteId) {
				return (await writerFor(personnelId)).findLeaderNote(noteId);
			},
			async insert(input) {
				return (await writerFor(input.personnelId)).createLeaderNote({
					author: input.author,
					text: input.text,
					createdAt: input.createdAt
				});
			},
			async setArchive(personnelId, noteId, archived) {
				return (await writerFor(personnelId)).setLeaderNoteArchive(noteId, archived);
			},
			async setText(personnelId, noteId, text, updatedAt) {
				return (await writerFor(personnelId)).setLeaderNoteText(noteId, text, updatedAt);
			},
			async delete(personnelId, noteId) {
				return (await writerFor(personnelId)).deleteLeaderNote(noteId);
			}
		},
		contributorLabels: (userIds) => request.organizationSettings.findMemberLabels(orgId, userIds)
	};
}

export function createRequestPersonnelRecordContext(request: AdmittedOrganizationRequest) {
	const rankCatalog = createSupabaseRankCatalogPersistence(request.supabase, request.auth.orgId);
	return {
		auth: request.auth,
		audit: request.audit,
		personnelSheets: createSupabasePersonnelSheetPersistence(request.supabase, request.auth.orgId),
		personnel: createSupabasePersonnelRecordPersistence(request.supabase, request.auth.orgId, request.auth.scopeSet),
		organizationPersonnel: createSupabasePersonnelRecordPersistence(request.supabase, request.auth.orgId),
		personnelLifecycle: createSupabasePersonnelLifecycleCommands(request.supabase, request.auth.orgId),
		roster: createSupabasePersonnelRosterReader(request.supabase, request.auth.orgId, request.auth.scopeSet),
		groups: createSupabaseGroupPersistence(request.supabase, request.auth.orgId, request.auth.scopeSet),
		loadRankCatalog: () =>
			loadOrganizationRankCatalog({ auth: request.auth, audit: request.audit, rankCatalog: rankCatalog })
	};
}

export function createRequestPersonnelLogBatchContext(request: AdmittedOrganizationRequest): PersonnelLogBatchContext {
	return {
		auth: request.auth,
		personnel: createSupabasePersonnelRecordPersistence(request.supabase, request.auth.orgId, request.auth.scopeSet),
		personnelArtifactWrites: createSupabasePersonnelArtifactWritePort(request.supabase, getAdminClient)
	};
}

export function createRequestRankCatalogContext(request: AdmittedOrganizationRequest) {
	return {
		trainingCatalog: createSupabaseTrainingCatalogPersistence(request.supabase, request.auth.orgId),
		auth: request.auth,
		audit: request.audit,
		rankCatalog: createSupabaseRankCatalogPersistence(request.supabase, request.auth.orgId),
		organizationPersonnel: createSupabasePersonnelRecordPersistence(request.supabase, request.auth.orgId)
	};
}

export function createRequestGroupContext(request: AdmittedOrganizationRequest) {
	return {
		auth: request.auth,
		audit: request.audit,
		groups: createSupabaseGroupPersistence(request.supabase, request.auth.orgId, request.auth.scopeSet),
		deletionReferences: createSupabaseCalendarDeletionReferences(request.supabase, request.auth.orgId)
	};
}

export function createRequestSelfPinContext(request: AdmittedOrganizationRequest) {
	return {
		auth: request.auth,
		audit: request.audit,
		selfPins: createSupabaseSelfPinPersistence(request.supabase, request.auth.orgId, request.auth.userId)
	};
}

export function createRequestPersonnelRosterContext(request: AdmittedOrganizationRequest) {
	return {
		auth: request.auth,
		roster: createSupabasePersonnelRosterReader(request.supabase, request.auth.orgId, request.auth.scopeSet)
	};
}

export function createRequestPersonnelDetailContext(request: AdmittedOrganizationRequest) {
	return {
		auth: request.auth,
		audit: request.audit,
		organizationPersonnel: createSupabasePersonnelRecordPersistence(request.supabase, request.auth.orgId),
		personnelSheets: createSupabasePersonnelSheetPersistence(request.supabase, request.auth.orgId),
		scope: request.scope
	};
}

export function createRequestPersonnelDetailLayoutContext(request: AdmittedOrganizationRequest) {
	return {
		auth: request.auth,
		audit: request.audit,
		artifactReads: createSupabasePersonnelArtifactReadPersistence(request.supabase, request.auth.orgId),
		calendar: {
			...createRequestAvailabilityContext(request),
			calendarCatalogs: createSupabaseCalendarCatalogPersistence(request.supabase, request.auth.orgId)
		}
	};
}

export function createRequestPersonnelExtendedInfoContext(request: AdmittedOrganizationRequest) {
	const organizationSettings = createSupabaseOrganizationSettingsReader(request.supabase);
	return {
		auth: request.auth,
		audit: request.audit,
		personnelSheets: createSupabasePersonnelSheetPersistence(request.supabase, request.auth.orgId),
		personnel: createSupabasePersonnelRecordPersistence(request.supabase, request.auth.orgId, request.auth.scopeSet),
		scope: request.scope,
		contributorLabels: (userIds: string[]) => organizationSettings.findMemberLabels(request.auth.orgId, userIds)
	};
}

export function createRequestPersonnelDataSheetContext(request: AdmittedOrganizationRequest) {
	return {
		...createRequestPersonnelRecordContext(request),
		...createRequestPersonnelExtendedInfoContext(request)
	};
}

export function createRequestPersonnelAwardContext(request: AdmittedOrganizationRequest) {
	return {
		auth: request.auth,
		audit: request.audit,
		disabledFeatures: request.disabledFeatures,
		personnelSheets: createSupabasePersonnelSheetPersistence(request.supabase, request.auth.orgId),
		organizationPersonnel: createSupabasePersonnelRecordPersistence(request.supabase, request.auth.orgId),
		scope: request.scope
	};
}

export function createRequestPersonnelLifecycleContext(request: AdmittedOrganizationRequest) {
	return {
		auth: request.auth,
		audit: request.audit,
		personnel: createSupabasePersonnelRecordPersistence(request.supabase, request.auth.orgId, request.auth.scopeSet),
		organizationPersonnel: createSupabasePersonnelRecordPersistence(request.supabase, request.auth.orgId),
		personnelLifecycle: createSupabasePersonnelLifecycleCommands(request.supabase, request.auth.orgId),
		artifactReads: createSupabasePersonnelArtifactReadPersistence(request.supabase, request.auth.orgId)
	};
}

export function createRequestPersonnelArchiveBatchContext(request: AdmittedOrganizationRequest) {
	return { ...createRequestPersonnelLifecycleContext(request), notifications: createRequestNotificationDelivery() };
}

export function createRequestPersonnelPermanentDeletionContext(request: AdmittedOrganizationRequest) {
	const notifications = createRequestNotificationDelivery();
	return {
		...createRequestPersonnelLifecycleContext(request),
		deletionReferences: createSupabaseCalendarDeletionReferences(request.supabase, request.auth.orgId),
		notifyPersonnelDeleted: (name: string) =>
			notifications.notifyAdmins(request.auth.orgId, request.auth.userId, {
				type: 'personnel_permanently_deleted',
				title: 'Personnel Permanently Deleted',
				message: `Personnel "${name}" was permanently deleted.`
			})
	};
}

export function createRequestPersonnelWorkspaceContext(request: AdmittedOrganizationRequest) {
	const rankCatalog = createSupabaseRankCatalogPersistence(request.supabase, request.auth.orgId);
	return {
		...createRequestPersonnelRosterContext(request),
		groups: createSupabaseGroupPersistence(request.supabase, request.auth.orgId, request.auth.scopeSet),
		selfPins: createSupabaseSelfPinPersistence(request.supabase, request.auth.orgId, request.auth.userId),
		loadRankCatalog: () => loadOrganizationRankCatalog({ auth: request.auth, rankCatalog: rankCatalog }),
		calendarCatalogs: createSupabaseCalendarCatalogPersistence(request.supabase, request.auth.orgId),
		personnelAwardAcknowledgement: createSupabasePersonnelAwardAcknowledgementPort(request.supabase),
		organizationSettings: createSupabaseOrganizationSettingsReader(request.supabase),
		disabledFeatures: request.disabledFeatures
	};
}

export function createRequestRosterSignalsContext(request: AdmittedOrganizationRequest) {
	const { supabase, auth } = request;
	const access = resolveSignalAccess(auth, request.disabledFeatures);
	const slices = createSupabaseRosterSignalSlices(supabase, auth.orgId, access);
	const sources: RosterSignalSources = {
		availability: createSupabaseRosterPresenceSignals(slices),
		training: createSupabaseTrainingRosterSignals(slices),
		criticalTasks: createSupabaseCriticalTaskRosterSignals(slices),
		evaluations: createSupabaseRatingSchemeRosterSignals(slices),
		followUps: createSupabaseRosterFollowUpSignals(slices),
		counseling: createSupabaseRosterCounselingSignals(slices)
	};
	return { access, sources };
}

export function createRequestPersonnelArchivedArtifactsContext(request: AdmittedOrganizationRequest) {
	return {
		artifacts: createRequestPersonnelArtifactsContext(request),
		leaderNotes: createRequestPersonnelLeaderNoteContext(request)
	};
}

export function createRequestPersonnelOverviewContext(request: AdmittedOrganizationRequest) {
	return {
		calendar: {
			...createRequestAvailabilityContext(request),
			calendarAssignments: createSupabaseCalendarAssignmentReader(request.supabase, request.auth.orgId),
			calendarCatalogs: createSupabaseCalendarCatalogPersistence(request.supabase, request.auth.orgId)
		},
		extendedInfo: createRequestPersonnelExtendedInfoContext(request),
		artifacts: createRequestPersonnelArtifactsContext(request),
		leaderNotes: createRequestPersonnelLeaderNoteContext(request)
	};
}

export function createRequestPersonnelReadinessContext(request: AdmittedOrganizationRequest) {
	const organizationSettings = createSupabaseOrganizationSettingsReader(request.supabase);
	const personnel = createSupabasePersonnelRecordPersistence(
		request.supabase,
		request.auth.orgId,
		request.auth.scopeSet
	);
	return {
		detail: { auth: request.auth, audit: request.audit },
		trainingCatalog: createSupabaseTrainingCatalogPersistence(request.supabase, request.auth.orgId),
		trainingCompletions: createSupabaseTrainingCompletionPersistence(request.supabase, request.auth.orgId),
		organizationSettings,
		criticalTaskLibrary: createSupabaseCriticalTaskLibraryPersistence(request.supabase, request.auth.orgId),
		criticalTaskCompletions: createSupabaseCriticalTaskCompletionPersistence(request.supabase, request.auth.orgId),
		ratingScheme: createSupabaseRatingSchemePersistence(request.supabase, request.auth.orgId),
		onboardingWorkflow: createSupabaseOnboardingWorkflowPersistence(request.supabase, request.auth.orgId),
		findPersonNames: (ids: string[]) => personnel.findDisplayNamesByIds(ids),
		loadLossWarningWindowDays: () => organizationSettings.findLossWarningWindowDays(request.auth.orgId),
		disabledFeatures: request.disabledFeatures
	};
}

export function createRequestPersonnelExportContext(request: AdmittedOrganizationRequest) {
	return {
		disabledFeatures: request.disabledFeatures,
		trainingCompletions: createSupabaseTrainingCompletionPersistence(request.supabase, request.auth.orgId),
		trainingCatalog: createSupabaseTrainingCatalogPersistence(request.supabase, request.auth.orgId),
		...createRequestAvailabilityContext(request),
		calendarCatalogs: createSupabaseCalendarCatalogPersistence(request.supabase, request.auth.orgId),
		organizationPersonnel: createSupabasePersonnelRecordPersistence(request.supabase, request.auth.orgId),
		groups: createSupabaseGroupPersistence(request.supabase, request.auth.orgId, request.auth.scopeSet),
		personnelWorkbookHistory: createSupabasePersonnelWorkbookHistoryReader(request.supabase, request.auth.orgId)
	};
}
