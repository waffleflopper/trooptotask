import {
	PersonnelDodIdConflict,
	type PersonnelAwardAcknowledgementPort,
	type PersonnelCalendarRosterPort,
	type PersonnelCriticalTasksRosterPort,
	type PersonnelDodIdSaveFailure,
	type PersonnelLifecycleCommandPort,
	type PersonnelOnboardingRosterPort,
	type PersonnelOrganizationExportPort,
	type PersonnelRatingSchemeRosterPort,
	type PersonnelScopeEnforcement,
	type PersonnelSheetPersistence,
	type PersonnelTrainingRosterPort,
	type PersonnelWorkbookHistoryReader,
	type PersonnelWriteSubject,
	type RankCatalogPersistence,
	type SavedPersonnelSheet,
	type SavedRankCatalogEntry
} from './contracts';
import { boundAttributeTimelines, loadOrganizationRankCatalog, toAttributeTimeline } from './index.server';
import { createTestArtifactReadPersistence } from './inMemoryPersonnelArtifacts.test-support.server';
import {
	createInMemoryGroupPersistence,
	createInMemoryPersonnelRecordPersistence,
	createInMemoryPersonnelRosterReader,
	createInMemorySelfPinPersistence
} from './inMemoryPersonnelPersistence.test-support.server';
import type { OrganizationAccessGrant } from '$lib/access/memberAccessShape';
import { RequestFailure } from '$lib/errors';
import type { Row } from '$lib/server/adapters/test-support/inMemoryRows';
import type { FixtureRowStore } from '$lib/server/adapters/test-support/inMemoryRows.types';

export function createInMemoryPersonnelOrganizationExportPort(
	rawStore: FixtureRowStore
): PersonnelOrganizationExportPort {
	return {
		listRows(actor, table) {
			return rawStore.findMany<Record<string, unknown>>(table, actor.orgId);
		}
	};
}

export function createTestScopeEnforcementPort(
	overrides?: Partial<PersonnelScopeEnforcement>
): PersonnelScopeEnforcement {
	const defaults: PersonnelScopeEnforcement = {
		async requireGroupAccess() {},
		async requireGroupAccessBatch() {}
	};

	return { ...defaults, ...overrides };
}

export async function inMemoryPersonnelRows(
	rawStore: FixtureRowStore,
	actor: Pick<OrganizationAccessGrant, 'orgId' | 'scopeSet'>,
	status: 'active' | 'all',
	ids?: string[]
) {
	if (actor.scopeSet.kind === 'groups' && actor.scopeSet.groupIds.length === 0) return [];
	if (ids && ids.length === 0) return [];
	return rawStore.findMany<Row>('personnel', actor.orgId, undefined, {
		select: '*, groups:groups!personnel_organization_group_fkey(name)',
		...(status === 'active' ? { isNull: { archived_at: true } } : {}),
		inFilters: {
			...(actor.scopeSet.kind === 'groups' ? { group_id: [...actor.scopeSet.groupIds] } : {}),
			...(ids ? { id: ids } : {})
		},
		orderBy: [
			{ column: 'last_name', ascending: true },
			{ column: 'first_name', ascending: true },
			{ column: 'id', ascending: true }
		]
	});
}

export function createInMemoryPersonnelAwardAcknowledgementPort(
	rawStore: FixtureRowStore
): PersonnelAwardAcknowledgementPort {
	return {
		async listAcknowledgedPersonnelIds(actor) {
			if (!actor.isPrivileged && actor.capabilityMap.personnel === 'none') return [];

			const [people, acknowledgements] = await Promise.all([
				inMemoryPersonnelRows(rawStore, actor, 'all'),
				rawStore.findMany<Row>('personnel_extended_info', actor.orgId, undefined, {
					isNull: { award_tracking_acknowledged_at: false }
				})
			]);
			const visibleIds = new Set(people.map((person) => person.id));
			return acknowledgements
				.map((row) => row.personnel_id as string)
				.filter((id) => visibleIds.has(id))
				.sort();
		}
	};
}

export function createInMemoryPersonnelLifecycleCommands(
	rawStore: FixtureRowStore,
	auth: Pick<OrganizationAccessGrant, 'orgId' | 'userId'>
): PersonnelLifecycleCommandPort {
	const findPerson = async (id: string) => {
		const person = await rawStore.findOne<{ archived_at: string | null }>('personnel', auth.orgId, { id });
		if (!person) throw new RequestFailure(404, 'Personnel not found');
		return person;
	};
	const archive = async (ids: readonly string[], archivedAt: string) => {
		const people = await Promise.all([...new Set(ids)].map(async (id) => ({ id, person: await findPerson(id) })));
		for (const { id, person } of people) {
			if (!person.archived_at) await rawStore.update('personnel', auth.orgId, id, { archived_at: archivedAt });
		}
	};
	return {
		archive,
		async restore(id) {
			if (!(await findPerson(id)).archived_at) return false;
			await rawStore.update('personnel', auth.orgId, id, { archived_at: null });
			return true;
		},
		async approveArchiveRequest(requestId, id, reviewedAt) {
			const request = await rawStore.findOne('deletion_requests', auth.orgId, {
				id: requestId,
				status: 'pending',
				resource_type: 'personnel',
				resource_id: id
			});
			if (!request) throw new RequestFailure(404, 'Pending deletion request not found');
			await archive([id], reviewedAt);
			await rawStore.update('deletion_requests', auth.orgId, requestId, {
				status: 'approved',
				reviewed_by: auth.userId,
				reviewed_at: reviewedAt,
				denial_reason: null
			});
		}
	};
}

function inMemoryPersonnelFromRow(row: Row) {
	return {
		id: row.id as string,
		slug: row.slug as string,
		rank: row.rank as string,
		lastName: row.last_name as string,
		firstName: row.first_name as string,
		mos: (row.mos as string) ?? '',
		clinicRole: (row.clinic_role as string) ?? '',
		ets: (row.ets as string | null) ?? null,
		deros: (row.deros as string | null) ?? null,
		groupId: (row.group_id as string | null) ?? null,
		groupName: ((row.groups as { name?: string } | null)?.name as string) ?? '',
		archivedAt: (row.archived_at as string | null) ?? null
	};
}

export function createInMemoryPersonnelCalendarRosterPort(rawStore: FixtureRowStore): PersonnelCalendarRosterPort {
	return {
		async listActive(actor) {
			return (await inMemoryPersonnelRows(rawStore, actor, 'active')).map(inMemoryPersonnelFromRow);
		},
		async listAttributeTimelines(actor, span) {
			const [history, assignments, excusals, forms, numbers] = await Promise.all([
				rawStore.findMany<Row>('personnel_attribute_history', actor.orgId),
				rawStore.findMany<Row & { date: string; assignee_id: string }>('daily_assignments', actor.orgId),
				rawStore.findMany<Row & { starts_on: string; ends_on: string | null; personnel_id: string }>(
					'roster_excusals',
					actor.orgId
				),
				rawStore.findMany<Row>('roster_forms', actor.orgId, { ends_on: null }),
				rawStore.findMany<Row & { form_id: string; personnel_id: string }>('roster_starting_numbers', actor.orgId)
			]);
			const openForms = new Set(forms.map(({ id }) => id));
			const referenced = new Set([
				...assignments.filter((row) => row.date >= span.from && row.date <= span.through).map((row) => row.assignee_id),
				...excusals
					.filter((row) => row.starts_on <= span.through && (row.ends_on === null || row.ends_on >= span.from))
					.map((row) => row.personnel_id),
				...numbers.filter((row) => openForms.has(row.form_id)).map((row) => row.personnel_id)
			]);
			return boundAttributeTimelines(
				(await inMemoryPersonnelRows(rawStore, actor, 'all')).map((row) =>
					toAttributeTimeline({ ...row, history: history.filter((entry) => entry.personnel_id === row.id) })
				),
				span,
				referenced
			);
		},
		async listAssigneeIds(actor) {
			return (await inMemoryPersonnelRows(rawStore, actor, 'all')).map((row) => row.id as string);
		},
		async findGroupIds(actor, ids) {
			return new Map(
				(await inMemoryPersonnelRows(rawStore, actor, 'all', ids)).map((row) => [
					row.id as string,
					(row.group_id as string) ?? null
				])
			);
		}
	};
}

export function createInMemoryPersonnelOnboardingRosterPort(rawStore: FixtureRowStore): PersonnelOnboardingRosterPort {
	return {
		async listRoster(actor, status) {
			return (await inMemoryPersonnelRows(rawStore, actor, status)).map(inMemoryPersonnelFromRow);
		},
		async findGroupIds(actor, ids) {
			return new Map(
				(await inMemoryPersonnelRows(rawStore, actor, 'all', ids)).map((row) => [
					row.id as string,
					(row.group_id as string | null) ?? null
				])
			);
		}
	};
}

function inMemoryPersonnelWriteSubject(row: Row): PersonnelWriteSubject {
	return {
		groupId: (row.group_id as string | null) ?? null,
		rank: (row.rank as string | null) ?? '',
		lastName: (row.last_name as string | null) ?? ''
	};
}

export function createInMemoryPersonnelTrainingRosterPort(rawStore: FixtureRowStore): PersonnelTrainingRosterPort {
	const listActive = async (actor: OrganizationAccessGrant) =>
		(await inMemoryPersonnelRows(rawStore, actor, 'active')).map(inMemoryPersonnelFromRow);
	return {
		listActiveForWorkspace: listActive,
		listActiveForReports: listActive,
		async findWriteSubjects(actor, ids) {
			return new Map(
				(await inMemoryPersonnelRows(rawStore, actor, 'all', ids)).map((row) => [
					row.id as string,
					inMemoryPersonnelWriteSubject(row)
				])
			);
		}
	};
}

export function createInMemoryPersonnelCriticalTasksRosterPort(
	rawStore: FixtureRowStore
): PersonnelCriticalTasksRosterPort {
	return {
		async listActiveForReadiness(actor) {
			return (await inMemoryPersonnelRows(rawStore, actor, 'active')).map(inMemoryPersonnelFromRow);
		},
		async findForHistory(actor, personnelId) {
			const rows = await inMemoryPersonnelRows(rawStore, actor, 'all', [personnelId]);
			return rows[0] ? inMemoryPersonnelFromRow(rows[0]) : null;
		},
		async listForBatchImport(actor) {
			return (await inMemoryPersonnelRows(rawStore, actor, 'all')).map(inMemoryPersonnelFromRow);
		},
		async findForCompletionWrite(actor, personnelId) {
			const rows = await inMemoryPersonnelRows(rawStore, actor, 'all', [personnelId]);
			const row = rows[0];
			return row
				? {
						groupId: (row.group_id as string | null) ?? null,
						archivedAt: (row.archived_at as string | null) ?? null
					}
				: null;
		}
	};
}

export async function inMemoryArchivedPersonIds(rawStore: FixtureRowStore, orgId: string): Promise<string[]> {
	const rows = await rawStore.findMany<Row>('personnel', orgId, undefined, { isNull: { archived_at: false } });
	return rows.map((row) => row.id as string);
}

export function createInMemoryPersonnelRatingSchemeRosterPort(
	rawStore: FixtureRowStore
): PersonnelRatingSchemeRosterPort {
	return {
		async listActiveReferences(actor) {
			return (await inMemoryPersonnelRows(rawStore, actor, 'active')).map((row) => ({
				id: row.id as string,
				rank: (row.rank as string) ?? '',
				lastName: (row.last_name as string) ?? '',
				firstName: (row.first_name as string) ?? ''
			}));
		},
		async listArchivedRatedPersonIds(actor) {
			return inMemoryArchivedPersonIds(rawStore, actor.orgId);
		},
		async findRatedPersonForWrite(actor, personnelId) {
			const rows = await inMemoryPersonnelRows(rawStore, actor, 'all', [personnelId]);
			return rows[0] ? inMemoryPersonnelWriteSubject(rows[0]) : null;
		},
		async hasEvaluatorReferences(actor, personnelIds) {
			const ids = [...new Set(personnelIds.map((id) => id.toLowerCase()))];
			if (!ids.length) return true;
			const rows = await rawStore.findMany<Row>('personnel', actor.orgId, undefined, { inFilters: { id: ids } });
			return rows.length === ids.length;
		},
		async findEvaluatorSubjects(actor, personnelIds) {
			if (!personnelIds.length) return new Map();
			const rows = await rawStore.findMany<Row>('personnel', actor.orgId, undefined, {
				inFilters: { id: [...new Set(personnelIds)] }
			});
			return new Map(
				rows.map((row) => [
					row.id as string,
					{ rank: (row.rank as string) ?? '', lastName: (row.last_name as string) ?? '' }
				])
			);
		}
	};
}

export function createTestRankCatalogPersistence(store: FixtureRowStore, orgId: string): RankCatalogPersistence {
	return {
		listEntries: () => store.findMany('organization_rank_catalog', orgId),
		findEntryByCode: (code) => store.findOne('organization_rank_catalog', orgId, { code }),
		saveEntries: (entries) =>
			store.upsertMany(
				'organization_rank_catalog',
				orgId,
				entries.map((entry) => ({ ...entry })),
				{ onConflict: 'organization_id,code' }
			),
		async setStatesByCodes(codes, state) {
			const entries = await store.findMany<SavedRankCatalogEntry>('organization_rank_catalog', orgId);
			return Promise.all(
				entries
					.filter((entry) => codes.includes(entry.code) && entry.state !== state)
					.map((entry) => store.update<SavedRankCatalogEntry>('organization_rank_catalog', orgId, entry.id, { state }))
			);
		},
		patchEntryById: (id, values) => store.update('organization_rank_catalog', orgId, id, { ...values })
	};
}

export function createTestPersonnelPersistence(
	rawStore: FixtureRowStore,
	store: FixtureRowStore,
	auth: OrganizationAccessGrant
) {
	const rankCatalog = createTestRankCatalogPersistence(store, auth.orgId);
	type StoredSheet = SavedPersonnelSheet & {
		award_tracking_acknowledged_at?: string | null;
	};
	function sheetResult(row: StoredSheet) {
		const sheet = { ...row };
		delete sheet.award_tracking_acknowledged_at;
		return sheet;
	}
	async function requireUniqueDodId(dodId: string | null, sheetId?: string) {
		if (dodId === null) return;
		const matches = await rawStore.findMany<StoredSheet>('personnel_extended_info', auth.orgId, { dod_id: dodId });
		if (matches.some((sheet) => sheet.id !== sheetId)) throw new PersonnelDodIdConflict();
	}
	const personnelSheets: PersonnelSheetPersistence = {
		findDodIdsInUse: async (dodIds) => {
			if (!auth.isPrivileged && !['operate', 'configure'].includes(auth.capabilityMap.personnel)) return [];
			const wanted = new Set(dodIds);
			const sheets = await rawStore.findMany<StoredSheet>('personnel_extended_info', auth.orgId);
			return [
				...new Set(sheets.flatMap((sheet) => (sheet.dod_id && wanted.has(sheet.dod_id) ? [sheet.dod_id] : [])))
			].sort();
		},
		listDodIds: async (only) => {
			if (!auth.isPrivileged && !['operate', 'configure'].includes(auth.capabilityMap.personnel)) return [];
			const [people, sheets] = await Promise.all([
				inMemoryPersonnelRows(rawStore, auth, 'all'),
				rawStore.findMany<StoredSheet>('personnel_extended_info', auth.orgId)
			]);
			const visibleIds = new Set(people.map((person) => person.id));
			return sheets.flatMap((sheet) =>
				visibleIds.has(sheet.personnel_id) && sheet.dod_id && (!only || only.includes(sheet.dod_id))
					? [{ personnelId: sheet.personnel_id, dodId: sheet.dod_id }]
					: []
			);
		},
		saveDodIds: async (rows) => {
			const failures: PersonnelDodIdSaveFailure[] = [];
			for (const { personnelId, dodId } of rows) {
				try {
					const sheet = await rawStore.findOne<StoredSheet>('personnel_extended_info', auth.orgId, {
						personnel_id: personnelId
					});
					await requireUniqueDodId(dodId, sheet?.id);
					const values = { dod_id: dodId, updated_by: auth.userId };
					if (sheet) await rawStore.update('personnel_extended_info', auth.orgId, sheet.id, values);
					else await rawStore.insert('personnel_extended_info', auth.orgId, { ...values, personnel_id: personnelId });
				} catch (error) {
					failures.push({ personnelId, reason: error instanceof PersonnelDodIdConflict ? 'conflict' : 'failed' });
				}
			}
			return failures;
		},
		listSheetsForPerson: async (personnelId) =>
			(await rawStore.findMany<StoredSheet>('personnel_extended_info', auth.orgId, { personnel_id: personnelId })).map(
				sheetResult
			),
		findSheetForPerson: async (personnelId) => {
			const row = await rawStore.findOne<StoredSheet>('personnel_extended_info', auth.orgId, {
				personnel_id: personnelId
			});
			return row ? sheetResult(row) : null;
		},
		createSheet: async (personnelId, values) => {
			if ('dod_id' in values) await requireUniqueDodId(values.dod_id);
			return sheetResult(
				await rawStore.insert<StoredSheet>('personnel_extended_info', auth.orgId, {
					...values,
					personnel_id: personnelId
				})
			);
		},
		replaceEditableSheetFields: async (id, values) => {
			await requireUniqueDodId(values.dod_id, id);
			const row = await rawStore.update<StoredSheet>('personnel_extended_info', auth.orgId, id, { ...values });
			return sheetResult(row);
		},
		setAwardAcknowledgedAt: async (id, value) => {
			await rawStore.update<StoredSheet>('personnel_extended_info', auth.orgId, id, {
				award_tracking_acknowledged_at: value
			});
		}
	};
	const personnelWorkbookHistory: PersonnelWorkbookHistoryReader = {
		listCounselingExportFacts: (personnelId) =>
			rawStore.findMany(
				'counseling_records',
				auth.orgId,
				{ personnel_id: personnelId },
				{ orderBy: [{ column: 'date_conducted', ascending: false }] }
			),
		listExtendedInfoExportFacts: (personnelId) =>
			rawStore.findMany('personnel_extended_info', auth.orgId, { personnel_id: personnelId })
	};
	return {
		artifactReads: createTestArtifactReadPersistence(store, auth.orgId),
		personnelSheets,
		personnelWorkbookHistory,
		personnel: createInMemoryPersonnelRecordPersistence(store, auth.orgId),
		organizationPersonnel: createInMemoryPersonnelRecordPersistence(rawStore, auth.orgId),
		roster: createInMemoryPersonnelRosterReader(store, auth.orgId),
		groups: createInMemoryGroupPersistence(store, auth.orgId, auth.scopeSet),
		selfPins: createInMemorySelfPinPersistence(store, auth.orgId, auth.userId),
		rankCatalog,
		loadRankCatalog: () => loadOrganizationRankCatalog({ auth, rankCatalog })
	};
}
