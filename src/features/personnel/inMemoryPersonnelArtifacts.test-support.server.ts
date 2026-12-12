import type {
	CounselingRecordRow,
	FollowUpRow,
	LeaderNoteRow,
	PersonnelArtifactReadPersistence,
	PersonnelArtifactWritePort,
	PersonnelDocumentRow
} from './contracts';
import type { FileCleanup } from '$features/organization/contracts';
import { RequestFailure } from '$lib/errors';
import type { FixtureFindOptions, FixtureRowStore } from '$lib/server/adapters/test-support/inMemoryRows.types';
import type { StoragePort } from '$lib/storage/contracts';

export function createInMemoryPersonnelArtifactWritePort(
	rawStore: FixtureRowStore,
	storage: StoragePort
): PersonnelArtifactWritePort {
	const retiredKeys = new Map<string, 'pending' | 'removed'>();
	const deletionReceipts = new Map<string, { personnelId: string; retiredKey: string | null }>();
	async function removeRetired(key: string | null): Promise<FileCleanup> {
		if (!key || retiredKeys.get(key) !== 'pending') return 'complete';
		const [bucket, ...path] = key.split('/');
		try {
			await storage.remove(bucket, [path.join('/')]);
		} catch {
			return 'pending';
		}
		retiredKeys.set(key, 'removed');
		return 'complete';
	}
	return {
		async createFollowUps(actor, personnelIds, entry) {
			const rows = await rawStore.insertMany<{ personnel_id: string }>(
				'personnel_follow_ups',
				actor.orgId,
				personnelIds.map((personnelId) => ({
					personnel_id: personnelId,
					title: entry.title,
					notes: entry.notes,
					due_date: entry.dueDate,
					status: 'open',
					created_by: entry.createdBy,
					created_at: entry.createdAt,
					updated_at: entry.createdAt
				}))
			);
			return rows.map((row) => row.personnel_id);
		},
		async createLeaderNotes(actor, personnelIds, entry) {
			const rows = await rawStore.insertMany<{ personnel_id: string }>(
				'leader_notes',
				actor.orgId,
				personnelIds.map((personnelId) => ({
					personnel_id: personnelId,
					author: entry.author,
					text: entry.text,
					created_at: entry.createdAt,
					updated_at: entry.createdAt
				}))
			);
			return rows.map((row) => row.personnel_id);
		},
		async findCounselingPersonId(actor, recordId) {
			const row = await rawStore.findOne<{ personnel_id: string }>('counseling_records', actor.orgId, { id: recordId });
			return row?.personnel_id ?? null;
		},
		async forPerson(actor, personnelId) {
			const person = await rawStore.findOne<{ group_id: string | null }>('personnel', actor.orgId, {
				id: personnelId
			});
			if (!person) throw new RequestFailure(404, 'Personnel record not found');
			if (
				!actor.isPrivileged &&
				(actor.capabilityMap.personnel === 'none' || actor.capabilityMap.personnel === 'view')
			) {
				throw new RequestFailure(403, 'You do not have permission to use personnel data');
			}
			if (
				!actor.isPrivileged &&
				actor.scopeSet.kind === 'groups' &&
				(!person.group_id || !actor.scopeSet.groupIds.includes(person.group_id))
			) {
				throw new RequestFailure(403, 'You do not have access to records outside your assigned scope');
			}
			const fileTable = (kind: 'counseling' | 'document') =>
				kind === 'counseling' ? 'counseling_records' : 'personnel_documents';
			const fileBucket = (kind: 'counseling' | 'document') =>
				kind === 'counseling' ? 'counseling-files' : 'personnel-documents';
			const filePrefix = (kind: 'counseling' | 'document') =>
				kind === 'counseling'
					? `${actor.orgId}/counseling-records/${personnelId}/`
					: `${actor.orgId}/personnel/${personnelId}/documents/`;
			const hasDotSegment = (path: string) => path.split('/').some((part) => part === '.' || part === '..');
			async function retireUnreferenced(kind: 'counseling' | 'document', path: string) {
				const key = `${fileBucket(kind)}/${path}`;
				if (retiredKeys.has(key) || (await rawStore.findOne(fileTable(kind), actor.orgId, { file_path: path })))
					return null;
				retiredKeys.set(key, 'pending');
				return key;
			}
			const rows = {
				find<T>(table: string, id: string) {
					return rawStore.findOne<T>(table, actor.orgId, { id, personnel_id: personnelId });
				},
				insert<T>(table: string, data: Record<string, unknown>) {
					if ('organization_id' in data || 'personnel_id' in data) {
						throw new RequestFailure(400, 'Artifact Person is bound by the write session');
					}
					return rawStore.insert<T>(table, actor.orgId, { ...data, personnel_id: personnelId });
				},
				async update<T>(table: string, id: string, patch: Record<string, unknown>) {
					if ('id' in patch || 'organization_id' in patch || 'personnel_id' in patch) {
						throw new RequestFailure(400, 'Artifact identity cannot be changed');
					}
					const row = await rawStore.findOne(table, actor.orgId, { id, personnel_id: personnelId });
					if (!row) throw new Error('Artifact not found');
					return rawStore.update<T>(table, actor.orgId, id, patch);
				},
				async delete(table: string, id: string) {
					const row = await rawStore.findOne(table, actor.orgId, { id, personnel_id: personnelId });
					if (!row) return;
					await rawStore.delete(table, actor.orgId, id);
				},
				async sumActiveDocumentBytes() {
					const rows = await rawStore.findMany<{ file_size_bytes: number }>(
						'personnel_documents',
						actor.orgId,
						{ personnel_id: personnelId },
						{ isNull: { archived_at: true } }
					);
					return rows.reduce((sum, row) => sum + (row.file_size_bytes ?? 0), 0);
				},
				async uploadFile(kind: 'counseling' | 'document', path: string, file: unknown) {
					if (!(file instanceof File)) throw new RequestFailure(400, 'An artifact file is required');
					const prefix =
						kind === 'counseling'
							? `${actor.orgId}/counseling-records/${personnelId}/`
							: `${actor.orgId}/personnel/${personnelId}/documents/`;
					if (!path.startsWith(prefix) || path.length === prefix.length) {
						throw new RequestFailure(400, 'Artifact file path is outside the authorized Person');
					}
					if (retiredKeys.has(`${fileBucket(kind)}/${path}`))
						throw new Error('This stored file was deleted and cannot be reused');
					await storage.upload(fileBucket(kind), path, file);
					return { async complete() {} };
				},
				async deleteArchivedFileArtifact(kind: 'counseling' | 'document', id: string, archivedAt: string | null) {
					const table = fileTable(kind);
					const receiptKey = `${actor.orgId}:${kind}:${id}`;
					const row = await rawStore.findOne<{ archived_at: string | null; file_path: string | null }>(
						table,
						actor.orgId,
						{ id, personnel_id: personnelId }
					);
					const deleted = !!row && archivedAt !== null && row.archived_at === archivedAt;
					if (deleted) {
						await rawStore.delete(table, actor.orgId, id);
						const owned = row.file_path?.startsWith(filePrefix(kind)) && !hasDotSegment(row.file_path);
						deletionReceipts.set(receiptKey, {
							personnelId,
							retiredKey: owned ? await retireUnreferenced(kind, row.file_path!) : null
						});
					}
					const receipt = deletionReceipts.get(receiptKey);
					if (!receipt || receipt.personnelId !== personnelId) return null;
					return { deleted, fileCleanup: await removeRetired(receipt.retiredKey) };
				},
				async reconcileFileAttachment(kind: 'counseling' | 'document', path: string) {
					if (!path.startsWith(filePrefix(kind)) || hasDotSegment(path)) {
						throw new RequestFailure(400, 'Artifact file path is outside the authorized Person');
					}
					const attached = await rawStore.findOne<{ id: string }>(fileTable(kind), actor.orgId, {
						personnel_id: personnelId,
						file_path: path
					});
					if (attached) return attached.id;
					await removeRetired(await retireUnreferenced(kind, path));
					return null;
				},
				async assertAttachable(kind: 'counseling' | 'document', path: string) {
					if (retiredKeys.has(`${fileBucket(kind)}/${path}`))
						throw new Error('This stored file was deleted and cannot be attached');
				}
			};
			return {
				findCounseling: (id) => rows.find<CounselingRecordRow>('counseling_records', id),
				async createCounseling(input) {
					await rows.assertAttachable('counseling', input.filePath);
					return rows.insert<CounselingRecordRow>('counseling_records', {
						date_conducted: input.dateConducted,
						title: input.title,
						subject: input.title,
						summary: input.summary,
						notes: input.summary,
						conducted_by: input.conductedBy,
						uploaded_by: input.uploadedBy,
						file_path: input.filePath,
						status: 'completed',
						created_at: input.createdAt
					});
				},
				setCounselingArchive: (id, archived) =>
					rows.update<CounselingRecordRow>('counseling_records', id, {
						archived_at: archived?.at ?? null,
						archived_by: archived?.by ?? null
					}),
				findDocument: (id) => rows.find<PersonnelDocumentRow>('personnel_documents', id),
				async createDocument(input) {
					await rows.assertAttachable('document', input.filePath);
					return rows.insert<PersonnelDocumentRow>('personnel_documents', {
						title: input.title,
						file_path: input.filePath,
						file_size_bytes: input.fileSizeBytes,
						content_type: input.contentType,
						uploaded_by: input.uploadedBy,
						created_at: input.createdAt
					});
				},
				setDocumentArchive: (id, archived) =>
					rows.update<PersonnelDocumentRow>('personnel_documents', id, {
						archived_at: archived?.at ?? null,
						archived_by: archived?.by ?? null
					}),
				findFollowUp: (id) => rows.find<FollowUpRow>('personnel_follow_ups', id),
				createFollowUp: (input) =>
					rows.insert<FollowUpRow>('personnel_follow_ups', {
						title: input.title,
						notes: input.notes,
						due_date: input.dueDate,
						status: 'open',
						created_by: input.createdBy,
						created_at: input.createdAt,
						updated_at: input.updatedAt
					}),
				patchFollowUp: (id, input) =>
					rows.update<FollowUpRow>('personnel_follow_ups', id, {
						...(input.title !== undefined ? { title: input.title } : {}),
						...(input.notes !== undefined ? { notes: input.notes } : {}),
						...(input.dueDate !== undefined ? { due_date: input.dueDate } : {}),
						...(input.status !== undefined ? { status: input.status } : {}),
						...(input.completed !== undefined
							? { completed_at: input.completed?.at ?? null, completed_by: input.completed?.by ?? null }
							: {}),
						...(input.archived !== undefined
							? { archived_at: input.archived?.at ?? null, archived_by: input.archived?.by ?? null }
							: {}),
						updated_at: input.updatedAt
					}),
				deleteFollowUp: (id) => rows.delete('personnel_follow_ups', id),
				findLeaderNote: (id) => rows.find<LeaderNoteRow>('leader_notes', id),
				createLeaderNote: (input) =>
					rows.insert<LeaderNoteRow>('leader_notes', {
						author: input.author,
						text: input.text,
						created_at: input.createdAt,
						updated_at: input.createdAt
					}),
				setLeaderNoteArchive: (id, archived) =>
					rows.update<LeaderNoteRow>('leader_notes', id, {
						archived_at: archived?.at ?? null,
						archived_by: archived?.by ?? null
					}),
				setLeaderNoteText: (id, text, updatedAt) =>
					rows.update<LeaderNoteRow>('leader_notes', id, { text, updated_at: updatedAt }),
				deleteLeaderNote: (id) => rows.delete('leader_notes', id),
				sumActiveDocumentBytes: rows.sumActiveDocumentBytes,
				uploadFile: rows.uploadFile,
				deleteArchivedFileArtifact: rows.deleteArchivedFileArtifact,
				reconcileFileAttachment: rows.reconcileFileAttachment
			};
		}
	};
}

function pageOptions(limit?: number, offset = 0): Pick<FixtureFindOptions, 'limit' | 'range'> {
	if (!offset) return { limit };
	return limit === undefined
		? { range: { from: offset, toInclusive: Number.MAX_SAFE_INTEGER } }
		: { range: { from: offset, toInclusive: offset + limit - 1 } };
}

export function createTestArtifactReadPersistence(
	store: FixtureRowStore,
	orgId: string
): PersonnelArtifactReadPersistence {
	return {
		async countRecords(personnelId) {
			const archivedRows = (table: string) =>
				store.findMany(table, orgId, { personnel_id: personnelId }, { isNull: { archived_at: false } });
			const [followUps, counselings, documents, notes] = await Promise.all([
				store.findMany<FollowUpRow>('personnel_follow_ups', orgId, { personnel_id: personnelId }),
				archivedRows('counseling_records'),
				archivedRows('personnel_documents'),
				archivedRows('leader_notes')
			]);
			return {
				openFollowUps: followUps.filter((row) => row.status === 'open').length,
				archived:
					followUps.filter((row) => row.status === 'archived').length +
					counselings.length +
					documents.length +
					notes.length
			};
		},
		listCounselingRecords: (personnelId, { archived, limit, offset, onOrBefore }) =>
			store.findMany(
				'counseling_records',
				orgId,
				{ personnel_id: personnelId },
				{
					isNull: { archived_at: !archived },
					...pageOptions(limit, offset),
					rangeFilters: onOrBefore ? [{ column: 'date_conducted', op: 'lte', value: onOrBefore }] : undefined,
					orderBy: [
						{ column: 'date_conducted', ascending: false },
						{ column: 'created_at', ascending: false }
					]
				}
			),
		countActiveCounselingRecords: async (personnelId) =>
			(
				await store.findMany(
					'counseling_records',
					orgId,
					{ personnel_id: personnelId },
					{ isNull: { archived_at: true } }
				)
			).length,
		listActiveCounselingDates: async (personnelId, since) =>
			(
				await store.findMany<CounselingRecordRow>(
					'counseling_records',
					orgId,
					{ personnel_id: personnelId },
					{ isNull: { archived_at: true }, rangeFilters: [{ column: 'date_conducted', op: 'gte', value: since }] }
				)
			).map((row) => row.date_conducted),
		findCounseling: (personnelId, id) => store.findOne('counseling_records', orgId, { id, personnel_id: personnelId }),
		listDocuments: (personnelId, { archived, limit, offset }) =>
			store.findMany(
				'personnel_documents',
				orgId,
				{ personnel_id: personnelId },
				{
					isNull: { archived_at: !archived },
					...pageOptions(limit, offset),
					orderBy: [{ column: 'created_at', ascending: false }]
				}
			),
		summarizeActiveDocuments: async (personnelId) => {
			const rows = await store.findMany<PersonnelDocumentRow>(
				'personnel_documents',
				orgId,
				{ personnel_id: personnelId },
				{ isNull: { archived_at: true } }
			);
			return { count: rows.length, bytes: rows.reduce((sum, row) => sum + row.file_size_bytes, 0) };
		},
		listFollowUps: (personnelId, { archived, limit }) =>
			store.findMany(
				'personnel_follow_ups',
				orgId,
				{ personnel_id: personnelId, ...(archived ? { status: 'archived' } : {}) },
				{
					...(archived ? {} : { notInFilters: { status: ['archived'] } }),
					limit,
					orderBy: [
						{ column: 'status', ascending: false },
						...(archived ? [{ column: 'archived_at', ascending: false }] : []),
						{ column: 'created_at', ascending: false }
					]
				}
			),
		async listOpenFollowUps(personnelId, limit) {
			const rows = await store.findMany<FollowUpRow>('personnel_follow_ups', orgId, {
				personnel_id: personnelId,
				status: 'open'
			});
			const byDue = (a: FollowUpRow, b: FollowUpRow) =>
				(a.due_date ?? '\uffff').localeCompare(b.due_date ?? '\uffff') ||
				a.created_at.localeCompare(b.created_at) ||
				a.id.localeCompare(b.id);
			return { rows: rows.toSorted(byDue).slice(0, limit), total: rows.length };
		},
		findDocument: (personnelId, id) => store.findOne('personnel_documents', orgId, { id, personnel_id: personnelId }),
		async countActiveLeaderNotes(personnelId) {
			const rows = await store.findMany(
				'leader_notes',
				orgId,
				{ personnel_id: personnelId },
				{ isNull: { archived_at: true } }
			);
			return rows.length;
		},
		async listLeaderNotePage(personnelId, { archived, limit, before }) {
			const options = {
				isNull: { archived_at: !archived },
				limit,
				orderBy: [
					{ column: 'created_at', ascending: false },
					{ column: 'id', ascending: false }
				]
			};
			if (!before) return store.findMany('leader_notes', orgId, { personnel_id: personnelId }, options);
			const tied = await store.findMany<LeaderNoteRow>(
				'leader_notes',
				orgId,
				{ personnel_id: personnelId, created_at: before.createdAt },
				{ ...options, rangeFilters: [{ column: 'id', op: 'lt', value: before.id }] }
			);
			if (tied.length === limit) return tied;
			return [
				...tied,
				...(await store.findMany<LeaderNoteRow>(
					'leader_notes',
					orgId,
					{ personnel_id: personnelId },
					{
						...options,
						limit: limit - tied.length,
						rangeFilters: [{ column: 'created_at', op: 'lt', value: before.createdAt }]
					}
				))
			];
		}
	};
}
