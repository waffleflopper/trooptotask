import { counselingRow, documentRow, followUpRow, leaderNoteRow } from './personnelArtifactRow.server';
import type {
	CounselingRecordRow,
	FollowUpRow,
	LeaderNoteRow,
	PersonnelDocumentRow
} from './personnelArtifactPersistence';
import type { SupabaseClient } from '$lib/server/database';
import type { Json, TablesInsert, TablesUpdate } from '$lib/server/database.types';
import { z } from 'zod';
import { POLICY_ACTION_CATALOG } from '$lib/access/policyEvaluator';
import { policyResourceForGroup, requireFeaturePolicy } from '$lib/access/index.server';
import { selectAllSupabaseRows } from '$lib/server/supabasePagination.server';
import { SENSITIVE_FILE_BUCKET } from '$lib/storage/sensitiveFiles';
import {
	registerOrganizationFileUpload,
	removeRetiredOrganizationFiles,
	type RetiredOrganizationFile
} from '$features/organization/index.server';
import type { FileCleanup } from '$features/organization/contracts';
import type { PersonnelArtifactWritePort, PersonnelArtifactWriter } from './contracts';
import { fail } from '$lib/errors';

const ARCHIVED_PERSON_MESSAGE = 'This person is archived. Restore them before adding records.';

interface ArtifactRows {
	counseling_records: CounselingRecordRow;
	personnel_documents: PersonnelDocumentRow;
	personnel_follow_ups: FollowUpRow;
	leader_notes: LeaderNoteRow;
}
type ArtifactTable = keyof ArtifactRows;
type ArtifactValues<T extends ArtifactTable> = Omit<TablesInsert<T>, 'id' | 'organization_id' | 'personnel_id'>;
type ArtifactPatch<T extends ArtifactTable> = Omit<TablesUpdate<T>, 'id' | 'organization_id' | 'personnel_id'>;
const COUNSELING_RECORDS_SELECT =
	'id,personnel_id,date_conducted,title,subject,summary,notes,uploaded_by,conducted_by,file_path,created_at,archived_at,archived_by';
const PERSONNEL_DOCUMENTS_SELECT =
	'id,personnel_id,title,file_path,file_size_bytes,content_type,uploaded_by,created_at,archived_at,archived_by';
const PERSONNEL_FOLLOW_UPS_SELECT =
	'id,personnel_id,title,notes,due_date,status,created_by,created_at,updated_at,completed_at,completed_by,archived_at,archived_by';
const LEADER_NOTES_SELECT = 'id,personnel_id,author,text,created_at,updated_at,archived_at,archived_by';
const ARTIFACT_TABLES: ReadonlySet<string> = new Set([
	'personnel_follow_ups',
	'counseling_records',
	'personnel_documents',
	'leader_notes'
]);

function assertArtifactPatch(patch: object): void {
	if ('id' in patch || 'organization_id' in patch || 'personnel_id' in patch) {
		fail(400, 'Artifact identity cannot be changed');
	}
}

function assertArtifactInsert(data: object): void {
	if ('organization_id' in data || 'personnel_id' in data) {
		fail(400, 'Artifact Person is bound by the write session');
	}
}

function assertArtifactTable(table: string): void {
	if (!ARTIFACT_TABLES.has(table)) fail(400, 'Unsupported Personnel artifact table');
}

type ArtifactFileKind = 'counseling' | 'document';

interface ArtifactOwner {
	kind: ArtifactFileKind;
	orgId: string;
	personnelId: string;
}

function ownedArtifactPrefix({ kind, orgId, personnelId }: ArtifactOwner): string {
	return kind === 'counseling'
		? `${orgId}/counseling-records/${personnelId}/`
		: `${orgId}/personnel/${personnelId}/documents/`;
}

const withDatabaseUuidCasing = ({ kind, orgId, personnelId }: ArtifactOwner): ArtifactOwner => ({
	kind,
	orgId: orgId.toLowerCase(),
	personnelId: personnelId.toLowerCase()
});

function artifactFileOwned(owner: ArtifactOwner, path: string): boolean {
	const prefix = ownedArtifactPrefix(owner);
	return (
		path.startsWith(prefix) &&
		path.length > prefix.length &&
		!path.split('/').some((part) => part === '..' || part === '.')
	);
}

const artifactBucket = (kind: ArtifactFileKind) =>
	kind === 'counseling' ? SENSITIVE_FILE_BUCKET : 'personnel-documents';

export function artifactFileTarget(kind: ArtifactFileKind, orgId: string, personnelId: string, path: string) {
	if (!artifactFileOwned({ kind, orgId, personnelId }, path))
		fail(400, 'Artifact file path is outside the authorized Person');
	return artifactBucket(kind);
}

interface FileDeletionOwner extends ArtifactOwner {
	expectedPath?: string | null;
}

export interface FileDeletion {
	deleted: boolean | null;
	retired: RetiredOrganizationFile | null;
}

export function parseFileDeletion(data: unknown, owner: FileDeletionOwner): FileDeletion | null {
	if (Array.isArray(data) && data.length === 0) return null;
	const row: unknown = Array.isArray(data) && data.length === 1 ? data[0] : null;
	if (typeof row !== 'object' || row === null) throw new Error('File artifact deletion was not acknowledged');
	const { deleted = null, bucket_id: bucket, object_name: key, file_removed: removed } = row as Record<string, unknown>;
	const expectedBucket = artifactBucket(owner.kind);
	if (deleted === null || typeof deleted === 'boolean') {
		if (removed === true && key === null && (bucket === null || bucket === expectedBucket))
			return { deleted, retired: null };
		if (
			removed === false &&
			bucket === expectedBucket &&
			typeof key === 'string' &&
			artifactFileOwned(withDatabaseUuidCasing(owner), key) &&
			(owner.expectedPath === undefined || key === owner.expectedPath)
		)
			return { deleted, retired: { bucket_id: expectedBucket, object_name: key } };
	}
	throw new Error('File artifact deletion was not acknowledged');
}

export async function finishFileCleanup(admin: SupabaseClient, deletion: FileDeletion): Promise<FileCleanup> {
	return deletion.retired ? removeRetiredOrganizationFiles(admin, [deletion.retired]) : 'complete';
}

const text = z.string();
const nullableText = z.string().nullable();
// The write RPCs return to_jsonb of the saved row. Each decoder reads the columns its Personnel row needs.
const SAVED_ROWS: { [T in ArtifactTable]: z.ZodType<ArtifactRows[T]> } = {
	counseling_records: z
		.object({
			id: text,
			personnel_id: text,
			date_conducted: text,
			title: text,
			subject: text,
			summary: nullableText,
			notes: nullableText,
			uploaded_by: text,
			conducted_by: nullableText,
			file_path: nullableText,
			created_at: text,
			archived_at: nullableText,
			archived_by: nullableText
		})
		.transform(counselingRow),
	personnel_documents: z
		.object({
			id: text,
			personnel_id: text,
			title: text,
			file_path: text,
			file_size_bytes: z.number(),
			content_type: text,
			uploaded_by: text,
			created_at: text,
			archived_at: nullableText,
			archived_by: nullableText
		})
		.transform(documentRow),
	personnel_follow_ups: z
		.object({
			id: text,
			personnel_id: text,
			title: text,
			notes: nullableText,
			due_date: nullableText,
			status: z.enum(['open', 'completed', 'archived']),
			created_by: text,
			created_at: text,
			updated_at: text,
			completed_at: nullableText,
			completed_by: nullableText,
			archived_at: nullableText,
			archived_by: nullableText
		})
		.transform(followUpRow),
	leader_notes: z
		.object({
			id: text,
			personnel_id: text,
			author: text,
			text,
			created_at: text,
			updated_at: text,
			archived_at: nullableText,
			archived_by: nullableText
		})
		.transform(leaderNoteRow)
};

function savedRow<T extends ArtifactTable>(table: T, saved: unknown): ArtifactRows[T] {
	const row = SAVED_ROWS[table].safeParse(saved);
	if (!row.success) throw new Error(`Personnel artifact write returned a malformed ${table} row`);
	return row.data;
}

function artifactCommands(admin: SupabaseClient, actor: { orgId: string; userId: string }) {
	return {
		async insert<T extends ArtifactTable>(
			table: T,
			personnelIds: readonly string[],
			values: ArtifactValues<T>
		): Promise<ArtifactRows[T][]> {
			assertArtifactTable(table);
			const tableName: string = table;
			const rows = personnelIds.map((personnelId) => ({ ...values, personnel_id: personnelId }));
			const { data, error } = await admin.rpc('insert_personnel_artifacts', {
				p_actor: actor.userId,
				p_organization_id: actor.orgId,
				p_table: tableName,
				p_rows: rows as Json
			});
			if (error) {
				if (error.code === '55000') fail(409, error.message);
				throw new Error(error.message);
			}
			if (data?.length !== rows.length)
				throw new Error(`Personnel artifact insert returned ${data?.length ?? 0} of ${rows.length} rows`);
			return data.map((saved) => savedRow(table, saved));
		},
		async update<T extends ArtifactTable>(
			table: T,
			personnelId: string,
			id: string,
			patch: ArtifactPatch<T>
		): Promise<ArtifactRows[T]> {
			assertArtifactTable(table);
			const tableName: string = table;
			const { data, error } = await admin.rpc('update_personnel_artifact', {
				p_actor: actor.userId,
				p_organization_id: actor.orgId,
				p_personnel_id: personnelId,
				p_table: tableName,
				p_id: id,
				p_patch: patch as Json
			});
			if (error) throw new Error(error.message);
			return savedRow(table, data);
		},
		async delete(table: 'leader_notes' | 'personnel_follow_ups', personnelId: string, id: string): Promise<void> {
			const { error } = await admin.rpc('delete_personnel_artifact', {
				p_actor: actor.userId,
				p_organization_id: actor.orgId,
				p_personnel_id: personnelId,
				p_table: table,
				p_id: id
			});
			if (error) throw new Error(error.message);
		}
	};
}

export function createSupabasePersonnelArtifactWritePort(
	requestClient: SupabaseClient,
	getAdminClient: () => SupabaseClient
): PersonnelArtifactWritePort {
	return {
		async forPerson(actor, personnelId): Promise<PersonnelArtifactWriter> {
			const { data: person, error } = await requestClient
				.from('personnel')
				.select('group_id,archived_at')
				.eq('organization_id', actor.orgId)
				.eq('id', personnelId)
				.maybeSingle();
			if (error) throw new Error(error.message);
			if (!person) fail(404, 'Personnel record not found');

			await requireFeaturePolicy(
				{ auth: actor },
				POLICY_ACTION_CATALOG.personnel.manageRecords,
				policyResourceForGroup(person.group_id),
				'personnel',
				personnelId
			);
			const admin = getAdminClient();
			const commands = artifactCommands(admin, actor);
			const requireActivePerson = () => {
				if (person.archived_at) fail(409, ARCHIVED_PERSON_MESSAGE);
			};
			const insertOne = async <T extends ArtifactTable>(table: T, values: ArtifactValues<T>) => {
				assertArtifactInsert(values);
				requireActivePerson();
				const [row] = await commands.insert(table, [personnelId], values);
				if (!row) throw new Error('Personnel artifact insert returned no row');
				return row;
			};
			const base = <Name extends ArtifactTable>(table: Name) => {
				assertArtifactTable(table);
				return admin.from(table);
			};

			const writer: PersonnelArtifactWriter = {
				async findCounseling(id) {
					const { data, error } = await base('counseling_records')
						.select(COUNSELING_RECORDS_SELECT)
						.eq('organization_id', actor.orgId)
						.eq('personnel_id', personnelId)
						.eq('id', id)
						.maybeSingle();
					if (error) throw new Error(error.message);
					return data ? counselingRow(data) : null;
				},
				async createCounseling(input) {
					assertArtifactInsert(input);
					return insertOne('counseling_records', {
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
				async setCounselingArchive(id, archived) {
					return commands.update('counseling_records', personnelId, id, {
						archived_at: archived?.at ?? null,
						archived_by: archived?.by ?? null
					});
				},
				async findDocument(id) {
					const { data, error } = await base('personnel_documents')
						.select(PERSONNEL_DOCUMENTS_SELECT)
						.eq('organization_id', actor.orgId)
						.eq('personnel_id', personnelId)
						.eq('id', id)
						.maybeSingle();
					if (error) throw new Error(error.message);
					return data ? documentRow(data) : null;
				},
				async createDocument(input) {
					assertArtifactInsert(input);
					return insertOne('personnel_documents', {
						title: input.title,
						file_path: input.filePath,
						file_size_bytes: input.fileSizeBytes,
						content_type: input.contentType,
						uploaded_by: input.uploadedBy,
						created_at: input.createdAt
					});
				},
				async setDocumentArchive(id, archived) {
					return commands.update('personnel_documents', personnelId, id, {
						archived_at: archived?.at ?? null,
						archived_by: archived?.by ?? null
					});
				},
				async findFollowUp(id) {
					const { data, error } = await base('personnel_follow_ups')
						.select(PERSONNEL_FOLLOW_UPS_SELECT)
						.eq('organization_id', actor.orgId)
						.eq('personnel_id', personnelId)
						.eq('id', id)
						.maybeSingle();
					if (error) throw new Error(error.message);
					return data ? followUpRow(data) : null;
				},
				async createFollowUp(input) {
					assertArtifactInsert(input);
					return insertOne('personnel_follow_ups', {
						title: input.title,
						notes: input.notes,
						due_date: input.dueDate,
						status: 'open',
						created_by: input.createdBy,
						created_at: input.createdAt,
						updated_at: input.updatedAt
					});
				},
				async patchFollowUp(id, input) {
					assertArtifactPatch(input);
					return commands.update('personnel_follow_ups', personnelId, id, {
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
					});
				},
				async deleteFollowUp(id) {
					await commands.delete('personnel_follow_ups', personnelId, id);
				},
				async findLeaderNote(id) {
					const { data, error } = await base('leader_notes')
						.select(LEADER_NOTES_SELECT)
						.eq('organization_id', actor.orgId)
						.eq('personnel_id', personnelId)
						.eq('id', id)
						.maybeSingle();
					if (error) throw new Error(error.message);
					return data ? leaderNoteRow(data) : null;
				},
				async createLeaderNote(input) {
					assertArtifactInsert(input);
					return insertOne('leader_notes', {
						author: input.author,
						text: input.text,
						created_at: input.createdAt,
						updated_at: input.createdAt
					});
				},
				async setLeaderNoteArchive(id, archived) {
					return commands.update('leader_notes', personnelId, id, {
						archived_at: archived?.at ?? null,
						archived_by: archived?.by ?? null
					});
				},
				async setLeaderNoteText(id, text, updatedAt) {
					return commands.update('leader_notes', personnelId, id, { text, updated_at: updatedAt });
				},
				async deleteLeaderNote(id) {
					await commands.delete('leader_notes', personnelId, id);
				},
				async sumActiveDocumentBytes() {
					const result = await selectAllSupabaseRows<{ file_size_bytes: number }>(async (from, to) => {
						const { data, error } = await admin
							.from('personnel_documents')
							.select('file_size_bytes')
							.eq('organization_id', actor.orgId)
							.eq('personnel_id', personnelId)
							.is('archived_at', null)
							.order('id', { ascending: true })
							.range(from, to);
						return { data, error };
					});
					if (result.error)
						throw new Error((result.error as { message?: string }).message ?? 'Document usage read failed');
					return (result.data ?? []).reduce((sum, row) => sum + (row.file_size_bytes ?? 0), 0);
				},
				async uploadFile(kind, path, file) {
					if (!(file instanceof File)) fail(400, 'An artifact file is required');
					requireActivePerson();
					const bucket = artifactFileTarget(kind, actor.orgId, personnelId, path);
					const registration = await registerOrganizationFileUpload(admin, {
						orgId: actor.orgId,
						userId: actor.userId,
						bucket,
						path
					});
					try {
						const { data, error } = await admin.storage.from(bucket).upload(path, file, { upsert: false });
						if (error) throw new Error(`Storage upload failed: ${error.message}`);
						if (data?.path !== path || data.fullPath !== `${bucket}/${path}`)
							throw new Error('Storage upload was not acknowledged');
					} catch (error) {
						await writer.reconcileFileAttachment(kind, path);
						await registration.complete();
						throw error;
					}
					return registration;
				},
				async deleteArchivedFileArtifact(kind, id, archivedAt) {
					const { data, error } = await admin.rpc('delete_archived_personnel_artifact', {
						p_organization_id: actor.orgId,
						p_personnel_id: personnelId,
						p_kind: kind,
						p_artifact_id: id,
						p_archived_at: archivedAt,
						p_actor: actor.userId
					});
					if (error) throw new Error(error.message);
					const deletion = parseFileDeletion(data, { kind, orgId: actor.orgId, personnelId });
					if (!deletion) return null;
					if (deletion.deleted === null) throw new Error('File artifact deletion was not acknowledged');
					return { deleted: deletion.deleted, fileCleanup: await finishFileCleanup(admin, deletion) };
				},
				async reconcileFileAttachment(kind, path) {
					const bucket = artifactFileTarget(kind, actor.orgId, personnelId, path);
					const { data, error } = await admin.rpc('reconcile_personnel_file_attachment', {
						p_organization_id: actor.orgId,
						p_personnel_id: personnelId,
						p_kind: kind,
						p_object_name: path
					});
					if (error) throw new Error(error.message);
					if (typeof data === 'string' && data) return data;
					if (data !== null) throw new Error('File attachment reconciliation was not acknowledged');
					await removeRetiredOrganizationFiles(admin, [{ bucket_id: bucket, object_name: path }]);
					return null;
				}
			};
			return writer;
		},
		async createFollowUps(actor, personnelIds, entry) {
			if (personnelIds.length === 0) return [];
			const rows = await artifactCommands(getAdminClient(), actor).insert('personnel_follow_ups', personnelIds, {
				title: entry.title,
				notes: entry.notes,
				due_date: entry.dueDate,
				status: 'open',
				created_by: entry.createdBy,
				created_at: entry.createdAt,
				updated_at: entry.createdAt
			});
			return rows.map((row) => row.personnel_id);
		},
		async createLeaderNotes(actor, personnelIds, entry) {
			if (personnelIds.length === 0) return [];
			const rows = await artifactCommands(getAdminClient(), actor).insert('leader_notes', personnelIds, {
				author: entry.author,
				text: entry.text,
				created_at: entry.createdAt,
				updated_at: entry.createdAt
			});
			return rows.map((row) => row.personnel_id);
		},
		async findCounselingPersonId(actor, recordId) {
			const { data, error } = await getAdminClient()
				.from('counseling_records')
				.select('personnel_id')
				.eq('organization_id', actor.orgId)
				.eq('id', recordId)
				.maybeSingle();
			if (error) throw new Error(error.message);
			return (data?.personnel_id as string | undefined) ?? null;
		}
	};
}
