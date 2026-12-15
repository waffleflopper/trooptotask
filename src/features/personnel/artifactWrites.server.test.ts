import { groupCoverageForTest } from '$lib/access/test-support/groupCoverage';
import { describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type { SupabaseClient } from '$lib/server/database';
import { createTestAuthContext } from '$lib/server/adapters/testContext.test-support';
import { createSupabasePersonnelArtifactWritePort } from './artifactWrites.server';

function member(personnel: 'view' | 'operate' | 'configure', groupIds: string[] = ['alpha']) {
	return createTestAuthContext({
		orgId: 'a1300000-0000-4000-8000-000000000001',
		userId: 'a1300000-0000-4000-8000-000000000002',
		role: 'member',
		isPrivileged: false,
		capabilityMap: {
			calendar: 'none',
			personnel,
			training: 'none',
			criticalTasks: 'none',
			onboarding: 'none',
			ratingScheme: 'none'
		},
		scopeSet: groupCoverageForTest({ kind: 'groups', groupIds })
	});
}

const savedFollowUp = (row: Record<string, unknown>) => ({
	id: 'artifact-1',
	personnel_id: 'person-1',
	title: 'Follow up',
	notes: null,
	due_date: null,
	status: 'open',
	created_by: 'actor',
	created_at: '2026-10-08',
	updated_at: '2026-10-08',
	completed_at: null,
	completed_by: null,
	archived_at: null,
	archived_by: null,
	...row
});

function client(row: Record<string, unknown> | null = { group_id: 'alpha' }) {
	const query = {
		select: vi.fn().mockReturnThis(),
		order: vi.fn().mockReturnThis(),
		eq: vi.fn().mockReturnThis(),
		insert: vi.fn().mockReturnThis(),
		update: vi.fn().mockReturnThis(),
		delete: vi.fn().mockReturnThis(),
		is: vi.fn().mockReturnThis(),
		in: vi.fn().mockReturnThis(),
		range: vi.fn().mockResolvedValue({ data: [{ file_size_bytes: 12 }, { file_size_bytes: 18 }], error: null }),
		maybeSingle: vi.fn().mockResolvedValue({ data: row, error: null }),
		single: vi.fn().mockResolvedValue({ data: { id: 'artifact-1', personnel_id: 'person-1' }, error: null })
	};
	const from = vi.fn(() => query);
	const storageBucket = {
		upload: vi.fn(async (path: string) => ({ data: { path, fullPath: `counseling-files/${path}` }, error: null })),
		remove: vi.fn(async (paths: string[]) => ({ data: paths.map((name) => ({ name })), error: null }))
	};
	const storage = { from: vi.fn(() => storageBucket) };
	const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => ({
		data:
			name === 'register_organization_file_upload'
				? args.p_upload_id
				: name === 'insert_personnel_artifacts'
					? (args.p_rows as Record<string, unknown>[]).map(savedFollowUp)
					: name === 'update_personnel_artifact'
						? savedFollowUp({ id: args.p_id, personnel_id: args.p_personnel_id, ...(args.p_patch as object) })
						: true,
		error: null
	}));
	return {
		from,
		query,
		rpc,
		storage,
		storageBucket,
		value: { from, storage, rpc } as unknown as SupabaseClient
	};
}

describe('Person-bound artifact writes', () => {
	it('does not open privileged persistence for a viewer, empty Group or foreign Person', async () => {
		const request = client();
		const admin = client();
		const getAdminClient = vi.fn(() => admin.value);
		const port = createSupabasePersonnelArtifactWritePort(request.value, getAdminClient);

		await expect(port.forPerson(member('view'), 'person-1')).rejects.toMatchObject({ status: 403 });
		await expect(port.forPerson(member('operate', []), 'person-1')).rejects.toMatchObject({ status: 403 });
		await expect(port.forPerson(member('operate', ['bravo']), 'person-1')).rejects.toMatchObject({ status: 403 });
		request.query.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
		await expect(port.forPerson(member('operate'), 'foreign-person')).rejects.toMatchObject({ status: 404 });
		expect(getAdminClient).not.toHaveBeenCalled();
	});

	it('binds updates and reads to the admitted Organization and Person', async () => {
		const request = client();
		const admin = client({ id: 'artifact-1', personnel_id: 'person-1' });
		const getAdminClient = vi.fn(() => admin.value);
		const writer = await createSupabasePersonnelArtifactWritePort(request.value, getAdminClient).forPerson(
			member('operate'),
			'person-1'
		);

		await writer.findFollowUp('artifact-1');
		await writer.createFollowUp({
			title: 'Follow up',
			notes: null,
			dueDate: null,
			createdBy: 'actor',
			createdAt: '2026-10-08',
			updatedAt: '2026-10-08'
		});
		await writer.patchFollowUp('artifact-1', { status: 'completed', updatedAt: '2026-10-08' });
		await writer.deleteFollowUp('artifact-1');
		const bound = {
			p_actor: 'a1300000-0000-4000-8000-000000000002',
			p_organization_id: 'a1300000-0000-4000-8000-000000000001',
			p_table: 'personnel_follow_ups'
		};
		expect(admin.rpc.mock.calls).toEqual([
			[
				'insert_personnel_artifacts',
				{
					...bound,
					p_rows: [
						{
							title: 'Follow up',
							notes: null,
							due_date: null,
							created_by: 'actor',
							created_at: '2026-10-08',
							updated_at: '2026-10-08',
							status: 'open',
							personnel_id: 'person-1'
						}
					]
				}
			],
			[
				'update_personnel_artifact',
				{
					...bound,
					p_personnel_id: 'person-1',
					p_id: 'artifact-1',
					p_patch: { status: 'completed', updated_at: '2026-10-08' }
				}
			],
			['delete_personnel_artifact', { ...bound, p_personnel_id: 'person-1', p_id: 'artifact-1' }]
		]);
		expect(admin.query.eq).toHaveBeenCalledWith('organization_id', 'a1300000-0000-4000-8000-000000000001');
		expect(admin.query.eq).toHaveBeenCalledWith('personnel_id', 'person-1');
		expect(admin.query.eq).toHaveBeenCalledWith('id', 'artifact-1');
	});

	it('rejects identity reassignment before privileged insert or update', async () => {
		const request = client();
		const admin = client();
		const writer = await createSupabasePersonnelArtifactWritePort(request.value, () => admin.value).forPerson(
			member('operate'),
			'person-1'
		);

		await expect(
			writer.createFollowUp(
				Object.assign(
					{
						title: 'Wrong Person',
						notes: null,
						dueDate: null,
						createdBy: 'actor',
						createdAt: '2026-10-08',
						updatedAt: '2026-10-08'
					},
					{ personnel_id: 'person-2' }
				)
			)
		).rejects.toMatchObject({ status: 400 });
		await expect(
			writer.patchFollowUp('artifact-1', Object.assign({ updatedAt: '2026-10-08' }, { organization_id: 'org-2' }))
		).rejects.toMatchObject({ status: 400 });
		expect(admin.from).not.toHaveBeenCalled();
		expect(admin.rpc).not.toHaveBeenCalled();
	});

	it('counts only bound active documents and protects the Person file prefix', async () => {
		const request = client();
		const admin = client();
		const writer = await createSupabasePersonnelArtifactWritePort(request.value, () => admin.value).forPerson(
			member('operate'),
			'person-1'
		);

		await expect(writer.sumActiveDocumentBytes()).resolves.toBe(30);
		expect(admin.query.eq).toHaveBeenCalledWith('organization_id', 'a1300000-0000-4000-8000-000000000001');
		expect(admin.query.eq).toHaveBeenCalledWith('personnel_id', 'person-1');
		expect(admin.query.is).toHaveBeenCalledWith('archived_at', null);

		const file = new File(['pdf'], 'record.pdf', { type: 'application/pdf' });
		const path = 'a1300000-0000-4000-8000-000000000001/counseling-records/person-1/record.pdf';
		await writer.uploadFile('counseling', path, file);
		expect(admin.storage.from).toHaveBeenCalledWith('counseling-files');
		expect(admin.storageBucket.upload).toHaveBeenCalledWith(path, file, { upsert: false });
		await expect(
			writer.uploadFile('document', 'a1300000-0000-4000-8000-000000000001/personnel/person-2/documents/x.pdf', file)
		).rejects.toMatchObject({
			status: 400
		});
		expect(admin.storageBucket.upload).toHaveBeenCalledTimes(1);
	});

	it('refuses an archived Person before uploading a file or writing a record', async () => {
		const request = client({ group_id: 'alpha', archived_at: '2026-10-08T12:00:00Z' });
		const admin = client();
		const writer = await createSupabasePersonnelArtifactWritePort(request.value, () => admin.value).forPerson(
			member('operate'),
			'person-1'
		);
		const refusal = { status: 409, message: 'This person is archived. Restore them before adding records.' };

		await expect(
			writer.uploadFile(
				'document',
				'a1300000-0000-4000-8000-000000000001/personnel/person-1/documents/x.pdf',
				new File(['pdf'], 'x.pdf', { type: 'application/pdf' })
			)
		).rejects.toMatchObject(refusal);
		await expect(
			writer.createLeaderNote({ author: 'actor', text: 'Note', createdAt: '2026-10-08' })
		).rejects.toMatchObject(refusal);
		expect(admin.storageBucket.upload).not.toHaveBeenCalled();
		expect(admin.rpc).not.toHaveBeenCalled();
	});

	it('reports the database refusal of a Person archived after the writer opened as 409', async () => {
		const request = client();
		const admin = client();
		const message = 'This person is archived. Restore them before adding records.';
		admin.rpc.mockResolvedValueOnce({ data: null, error: { code: '55000', message } } as never);
		const port = createSupabasePersonnelArtifactWritePort(request.value, () => admin.value);

		await expect(
			port.createFollowUps(member('operate'), ['person-1'], {
				title: 'Call',
				notes: '',
				dueDate: null,
				createdBy: 'actor',
				createdAt: '2026-10-08'
			})
		).rejects.toMatchObject({ status: 409, message });
	});

	it('rejects a saved row that is missing or does not match its table', async () => {
		const request = client();
		const admin = client();
		const writer = await createSupabasePersonnelArtifactWritePort(request.value, () => admin.value).forPerson(
			member('operate'),
			'person-1'
		);
		const patch = () => writer.patchFollowUp('artifact-1', { status: 'completed', updatedAt: '2026-10-08' });
		const malformed = 'Personnel artifact write returned a malformed personnel_follow_ups row';

		for (const data of [
			null,
			savedFollowUp({ status: undefined }),
			savedFollowUp({ status: 'not-a-real-status' }),
			savedFollowUp({ title: 42 }),
			[savedFollowUp({})]
		]) {
			admin.rpc.mockResolvedValueOnce({ data, error: null } as never);
			await expect(patch()).rejects.toThrow(malformed);
		}
		await expect(patch()).resolves.toMatchObject({ id: 'artifact-1', status: 'completed' });

		const followUps = (personnelIds: string[]) =>
			createSupabasePersonnelArtifactWritePort(request.value, () => admin.value).createFollowUps(
				member('operate'),
				personnelIds,
				{ title: 'Call', notes: '', dueDate: null, createdBy: 'actor', createdAt: '2026-10-08' }
			);
		admin.rpc.mockResolvedValueOnce({ data: null, error: null } as never);
		await expect(followUps(['person-1'])).rejects.toThrow('Personnel artifact insert returned 0 of 1 rows');
		admin.rpc.mockResolvedValueOnce({ data: [savedFollowUp({ personnel_id: 'person-1' })], error: null } as never);
		await expect(followUps(['person-1', 'person-2'])).rejects.toThrow('Personnel artifact insert returned 1 of 2 rows');
		admin.rpc.mockResolvedValueOnce({ data: [{ id: 'row-1', personnel_id: 'person-1' }], error: null } as never);
		await expect(followUps(['person-1'])).rejects.toThrow(malformed);
	});
});

describe('Person-bound registered Storage transport', () => {
	const kinds = ['document', 'counseling'] as const;
	type Fault = 'stored' | 'rejected' | 'upload-lost' | 'upload-key' | 'reconcile-down';
	function finite(kind: (typeof kinds)[number], fault: Fault) {
		const actor = member('operate');
		const bucket = kind === 'document' ? 'personnel-documents' : 'counseling-files';
		const path =
			kind === 'document'
				? `${actor.orgId}/personnel/person-1/documents/unique.pdf`
				: `${actor.orgId}/counseling-records/person-1/unique.pdf`;
		const registrations = new Map<string, Record<string, unknown>>();
		const files = new Map<string, string>();
		const retired = new Set<string>();
		const transport: typeof fetch = async (resource, init) => {
			const url = new URL(String(resource));
			if (url.pathname === '/rest/v1/personnel') return Response.json({ group_id: 'alpha' });
			if (init?.method === 'DELETE' && url.pathname === `/storage/v1/object/${bucket}`) {
				const prefixes = JSON.parse(String(init.body)).prefixes as string[];
				return Response.json(prefixes.filter((key) => files.delete(key)).map((name) => ({ name })));
			}
			if (url.pathname.includes('/rpc/')) {
				const args = JSON.parse(String(init?.body)) as Record<string, unknown>;
				if (url.pathname.endsWith('/register_organization_file_upload')) {
					registrations.set(String(args.p_upload_id), args);
					return Response.json(args.p_upload_id);
				}
				if (url.pathname.endsWith('/settle_organization_file_upload')) {
					const exact = JSON.stringify(registrations.get(String(args.p_upload_id))) === JSON.stringify(args);
					if (exact) registrations.delete(String(args.p_upload_id));
					return Response.json(exact);
				}
				if (url.pathname.endsWith('/reconcile_personnel_file_attachment')) {
					if (fault === 'reconcile-down') return Response.json({ message: 'Provider unavailable' }, { status: 503 });
					retired.add(String(args.p_object_name));
					return Response.json(null);
				}
				if (url.pathname.endsWith('/complete_organization_file_retirements')) return Response.json(true);
			}
			if (init?.method === 'POST' && url.pathname === `/storage/v1/object/${bucket}/${path}`) {
				if (![...registrations.values()].some((r) => r.p_bucket_id === bucket && r.p_object_name === path))
					return Response.json({ message: 'Unregistered upload' }, { status: 403 });
				if (fault === 'rejected' || fault === 'reconcile-down')
					return Response.json({ message: 'Gateway timeout' }, { status: 504 });
				files.set(path, await ((init.body as FormData).get('') as File).text());
				if (fault === 'upload-lost') throw new TypeError('Lost response after byte write');
				return Response.json({
					Id: 'a1300000-0000-4000-8000-000000000501',
					Key: fault === 'upload-key' ? `${bucket}/wrong.pdf` : `${bucket}/${path}`
				});
			}
			throw new Error(`Unexpected finite provider operation ${init?.method} ${url.pathname}`);
		};
		const client = createClient('http://artifact-upload.invalid', 'synthetic-key', {
			auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
			global: { fetch: transport }
		});
		const writer = createSupabasePersonnelArtifactWritePort(client, () => client).forPerson(actor, 'person-1');
		const upload = async () =>
			(await writer).uploadFile(kind, path, new File(['%PDF-1.7'], 'unique.pdf', { type: 'application/pdf' }));
		return { upload, path, registrations, files, retired };
	}

	it.each(kinds)(
		'%s upload keeps its registration open for the caller to settle once the record is written',
		async (kind) => {
			const run = finite(kind, 'stored');

			await run.upload();

			expect(run.registrations.size).toBe(1);
			expect([...run.files.keys()]).toEqual([run.path]);
		}
	);

	it.each(kinds)(
		'%s upload retires the key, removes stored bytes and settles the registration when the upload fails',
		async (kind) => {
			for (const fault of ['rejected', 'upload-lost', 'upload-key'] as const) {
				const run = finite(kind, fault);

				await expect(run.upload()).rejects.toThrow();

				expect(run.registrations.size).toBe(0);
				expect([...run.retired]).toEqual([run.path]);
				expect(run.files.size).toBe(0);
			}
		}
	);

	it.each(kinds)('%s upload keeps its registration open when the failed key cannot be retired', async (kind) => {
		const run = finite(kind, 'reconcile-down');

		await expect(run.upload()).rejects.toThrow();

		expect(run.registrations.size).toBe(1);
		expect(run.retired.size).toBe(0);
	});
});

describe('Person-bound file retirement transport', () => {
	const actor = member('operate');
	const PERSON = 'a1300000-0000-4000-8000-0000000000a1';
	const OTHER_PERSON = 'a1300000-0000-4000-8000-0000000000b2';
	const OTHER_ORG = 'a1300000-0000-4000-8000-0000000000c3';
	const owned = {
		document: { bucket: 'personnel-documents', path: `${actor.orgId}/personnel/${PERSON}/documents/unique.pdf` },
		counseling: { bucket: 'counseling-files', path: `${actor.orgId}/counseling-records/${PERSON}/unique.pdf` }
	} as const;
	const path = owned.document.path;
	const stored = `personnel-documents/${path}`;
	function committedSqlModel(options: {
		rows?: unknown;
		attachedId?: string | null;
		files?: string[];
		storage?: 'ok' | 'lost';
		personnelId?: string;
	}) {
		const files = new Set(options.files ?? []);
		const completed: string[] = [];
		const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
		const transport: typeof fetch = async (resource, init) => {
			const url = new URL(String(resource));
			if (url.pathname === '/rest/v1/personnel') return Response.json({ group_id: 'alpha' });
			const args = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
			if (url.pathname.startsWith('/rest/v1/rpc/')) {
				const name = url.pathname.slice('/rest/v1/rpc/'.length);
				calls.push({ name, args });
				if (name === 'delete_archived_personnel_artifact') return Response.json(options.rows ?? []);
				if (name === 'reconcile_personnel_file_attachment')
					return options.attachedId === 'held-elsewhere'
						? Response.json(
								{ code: '23505', message: 'This stored file is attached to another record' },
								{ status: 409 }
							)
						: Response.json(options.attachedId ?? null);
				if (name === 'complete_organization_file_retirements') {
					completed.push(...(args.p_object_names as string[]).map((name) => `${args.p_bucket_id}/${name}`));
					return Response.json((args.p_object_names as string[]).length);
				}
			}
			const bucket = init?.method === 'DELETE' && /^\/storage\/v1\/object\/([^/]+)$/.exec(url.pathname)?.[1];
			if (bucket) {
				calls.push({ name: `DELETE ${bucket}`, args });
				if (options.storage === 'lost') throw new TypeError('Removal outcome unknown');
				const { prefixes } = args as { prefixes: string[] };
				return Response.json(prefixes.filter((name) => files.delete(`${bucket}/${name}`)).map((name) => ({ name })));
			}
			throw new Error(`Unexpected finite provider operation ${init?.method} ${url.pathname}`);
		};
		const client = createClient('http://artifact-retirement.invalid', 'synthetic-key', {
			auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
			global: { fetch: transport }
		});
		return {
			files,
			completed,
			calls,
			writer: createSupabasePersonnelArtifactWritePort(client, () => client).forPerson(
				actor,
				options.personnelId ?? PERSON
			)
		};
	}
	const deleteArchived = async (
		run: ReturnType<typeof committedSqlModel>,
		kind: 'document' | 'counseling' = 'document'
	) => (await run.writer).deleteArchivedFileArtifact(kind, 'doc-1', '2026-10-01T00:00:00+00:00');
	const pending = { deleted: true, bucket_id: 'personnel-documents', object_name: path, file_removed: false };

	it('deletes an archived metadata-only document whose bytes are already absent', async () => {
		const run = committedSqlModel({ rows: [pending] });
		await expect(deleteArchived(run)).resolves.toEqual({ deleted: true, fileCleanup: 'complete' });
		expect(run.calls[0]).toEqual({
			name: 'delete_archived_personnel_artifact',
			args: {
				p_organization_id: actor.orgId,
				p_personnel_id: PERSON,
				p_kind: 'document',
				p_artifact_id: 'doc-1',
				p_archived_at: '2026-10-01T00:00:00+00:00',
				p_actor: actor.userId
			}
		});
		expect(run.completed).toEqual([stored]);
	});

	it.each(['document', 'counseling'] as const)(
		'confirms each %s receipt state SQL emits, removing only a pending retired key',
		async (kind) => {
			const { bucket, path } = owned[kind];
			const key = `${bucket}/${path}`;
			const unretired = committedSqlModel({
				rows: [{ deleted: true, bucket_id: null, object_name: null, file_removed: true }],
				files: [key]
			});
			await expect(deleteArchived(unretired, kind)).resolves.toEqual({ deleted: true, fileCleanup: 'complete' });
			const drained = committedSqlModel({
				rows: [{ deleted: false, bucket_id: bucket, object_name: null, file_removed: true }],
				files: [key]
			});
			await expect(deleteArchived(drained, kind)).resolves.toEqual({ deleted: false, fileCleanup: 'complete' });
			for (const run of [unretired, drained]) {
				expect(run.calls.map((call) => call.name)).toEqual(['delete_archived_personnel_artifact']);
				expect(run.files).toEqual(new Set([key]));
			}

			const retry = committedSqlModel({
				rows: [{ deleted: false, bucket_id: bucket, object_name: path, file_removed: false }],
				files: [key]
			});
			await expect(deleteArchived(retry, kind)).resolves.toEqual({ deleted: false, fileCleanup: 'complete' });
			expect(retry.files).toEqual(new Set());
			expect(retry.completed).toEqual([key]);
		}
	);

	it('accepts the lowercase SQL key when the route names the Person in uppercase', async () => {
		const run = committedSqlModel({ rows: [pending], files: [stored], personnelId: PERSON.toUpperCase() });
		await expect(deleteArchived(run)).resolves.toEqual({ deleted: true, fileCleanup: 'complete' });
		expect(run.files).toEqual(new Set());
		expect(run.completed).toEqual([stored]);
	});

	const foreignPerson = `${actor.orgId}/personnel/${OTHER_PERSON}/documents/unique.pdf`;
	const foreignOrg = `${OTHER_ORG}/personnel/${PERSON}/documents/unique.pdf`;
	const dotted = `${actor.orgId}/personnel/${PERSON}/documents/../../${OTHER_PERSON}/documents/unique.pdf`;
	it.each([
		['a pending row without a key', [{ ...pending, object_name: null }]],
		['a pending row without a bucket', [{ ...pending, bucket_id: null }]],
		['a pending row without a target', [{ ...pending, bucket_id: null, object_name: null }]],
		['a completed row that still names a key', [{ ...pending, file_removed: true }]],
		['the other family bucket', [{ ...pending, bucket_id: 'counseling-files' }]],
		['another Person key', [{ ...pending, object_name: foreignPerson }]],
		['another Organization key', [{ ...pending, object_name: foreignOrg }]],
		['a counseling-family key', [{ ...pending, object_name: owned.counseling.path }]],
		['a dot-segment key', [{ ...pending, object_name: dotted }]],
		['a non-string key', [{ ...pending, object_name: 42 }]],
		['missing target fields', [{ deleted: true, file_removed: false }]],
		['no deleted flag', [{ bucket_id: 'personnel-documents', object_name: path, file_removed: false }]],
		['a non-boolean deleted flag', [{ ...pending, deleted: 'true' }]],
		['a non-array body', pending]
	])('rejects a receipt with %s and leaves every stored file and retirement untouched', async (_label, rows) => {
		const protectedFiles = [
			stored,
			`counseling-files/${path}`,
			`personnel-documents/${foreignPerson}`,
			`personnel-documents/${foreignOrg}`,
			`personnel-documents/${owned.counseling.path}`,
			`personnel-documents/${dotted}`
		];
		const run = committedSqlModel({ rows, files: protectedFiles });
		await expect(deleteArchived(run)).rejects.toThrow('File artifact deletion was not acknowledged');
		expect(run.calls.map((call) => call.name)).toEqual(['delete_archived_personnel_artifact']);
		expect(run.files).toEqual(new Set(protectedFiles));
	});

	it('reports pending cleanup when the removal response is lost', async () => {
		const run = committedSqlModel({ rows: [pending], files: [stored], storage: 'lost' });
		await expect(deleteArchived(run)).resolves.toEqual({ deleted: true, fileCleanup: 'pending' });
		expect(run.files).toEqual(new Set([stored]));
		expect(run.completed).toEqual([]);
	});

	it('returns no deletion when neither the conditional delete nor a receipt applies', async () => {
		const run = committedSqlModel({ rows: [] });
		await expect(deleteArchived(run)).resolves.toBeNull();
	});

	it('returns an attached artifact without touching its bytes, or retires and removes an unattached key', async () => {
		const attached = committedSqlModel({ attachedId: 'doc-7', files: [stored] });
		await expect((await attached.writer).reconcileFileAttachment('document', path)).resolves.toBe('doc-7');
		expect(attached.files).toEqual(new Set([stored]));
		const unattached = committedSqlModel({ attachedId: null, files: [stored] });
		await expect((await unattached.writer).reconcileFileAttachment('document', path)).resolves.toBeNull();
		expect(unattached.files).toEqual(new Set());
		expect(unattached.completed).toEqual([stored]);
		await expect((await unattached.writer).reconcileFileAttachment('document', foreignPerson)).rejects.toMatchObject({
			status: 400
		});
	});

	it('keeps the bytes of a key another record still references when reconciliation refuses it', async () => {
		const run = committedSqlModel({ attachedId: 'held-elsewhere', files: [stored] });
		await expect((await run.writer).reconcileFileAttachment('document', path)).rejects.toThrow(
			'This stored file is attached to another record'
		);
		expect(run.files).toEqual(new Set([stored]));
		expect(run.completed).toEqual([]);
	});
});

describe('Batch log writes for admitted People', () => {
	function batchClient() {
		const inserted: Array<{ actor: unknown; org: unknown; table: unknown; rows: Record<string, unknown>[] }> = [];
		const admin = {
			rpc: async (name: string, args: Record<string, unknown>) => {
				if (name !== 'insert_personnel_artifacts') throw new Error(`unexpected ${name}`);
				const rows = args.p_rows as Record<string, unknown>[];
				inserted.push({ actor: args.p_actor, org: args.p_organization_id, table: args.p_table, rows });
				return {
					data: rows.map((row, at) => ({
						id: `row-${at}`,
						completed_at: null,
						completed_by: null,
						archived_at: null,
						archived_by: null,
						...row
					})),
					error: null
				};
			}
		} as unknown as SupabaseClient;
		return { inserted, admin };
	}

	it('writes every follow-up and note in one command bound to the actor and their Organization', async () => {
		const { inserted, admin } = batchClient();
		const port = createSupabasePersonnelArtifactWritePort({} as SupabaseClient, () => admin);
		const actor = member('operate');

		await expect(
			port.createFollowUps(actor, ['person-1', 'person-2'], {
				title: 'Weapons card',
				notes: '',
				dueDate: '2026-10-30',
				createdBy: actor.userId,
				createdAt: '2026-10-23T12:00:00.000Z'
			})
		).resolves.toEqual(['person-1', 'person-2']);
		await expect(
			port.createLeaderNotes(actor, ['person-2'], {
				author: actor.userId,
				text: 'Great range day',
				createdAt: '2026-10-23T12:00:00.000Z'
			})
		).resolves.toEqual(['person-2']);
		await expect(
			port.createLeaderNotes(actor, [], { author: actor.userId, text: 'x', createdAt: '2026-10-23T12:00:00.000Z' })
		).resolves.toEqual([]);

		expect(
			inserted.map(({ actor: by, org, table, rows }) => [by, org, table, rows.map((row) => row.personnel_id)])
		).toEqual([
			[actor.userId, actor.orgId, 'personnel_follow_ups', ['person-1', 'person-2']],
			[actor.userId, actor.orgId, 'leader_notes', ['person-2']]
		]);
		expect(inserted[0].rows[0]).toMatchObject({
			status: 'open',
			due_date: '2026-10-30',
			created_by: 'a1300000-0000-4000-8000-000000000002'
		});
	});
});
