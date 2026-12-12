import { createPersonnelArtifactDeliveryContext } from '$lib/server/adapters/personnelRequestContexts.server';
import { describe, expect, it } from 'vitest';
import { createTestContext } from '$lib/server/adapters/testContext.test-support';
import { handleUseCaseRequest } from '$lib/server/adapters/httpAdapter';
import { _getConfig, _postConfig } from './+server';
import { _patchConfig } from './[documentId]/+server';

const PERSON_ID = '00000000-0000-4000-8000-0000000000a1';
const DOCUMENT_ID = '00000000-0000-4000-8000-0000000000d1';

const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);

function seedPersonnel(ctx: ReturnType<typeof createTestContext>) {
	ctx.store.seed('personnel', [{ id: PERSON_ID, organization_id: ctx.auth.orgId, group_id: null }]);
}

describe('/api/personnel/[id]/documents', () => {
	it('creates and lists personnel documents through API configs', async () => {
		const ctx = createTestContext({
			auth: {
				capabilityMap: {
					calendar: 'view',
					personnel: 'configure',
					training: 'view',
					criticalTasks: 'view',
					onboarding: 'view',
					ratingScheme: 'view'
				},
				scopeSet: { kind: 'organization' }
			}
		});
		seedPersonnel(ctx);

		const created = await handleUseCaseRequest(
			_postConfig,
			ctx,
			{
				personnelId: PERSON_ID,
				title: 'BLS Card',
				file: new File([PDF_BYTES], 'bls.pdf', { type: 'application/pdf' })
			},
			() => createPersonnelArtifactDeliveryContext(ctx)
		);
		const records = await handleUseCaseRequest(_getConfig, ctx, { personnelId: PERSON_ID }, () =>
			createPersonnelArtifactDeliveryContext(ctx)
		);

		expect(created.title).toBe('BLS Card');
		expect(records).toHaveLength(1);
	});

	it('requires Personnel configure capability for sensitive document reads', async () => {
		const ctx = createTestContext({
			auth: {
				capabilityMap: {
					calendar: 'view',
					personnel: 'operate',
					training: 'view',
					criticalTasks: 'view',
					onboarding: 'view',
					ratingScheme: 'view'
				},
				scopeSet: { kind: 'organization' }
			}
		});
		seedPersonnel(ctx);

		await expect(
			handleUseCaseRequest(_getConfig, ctx, { personnelId: PERSON_ID }, () =>
				createPersonnelArtifactDeliveryContext(ctx)
			)
		).rejects.toMatchObject({
			status: 403
		});
	});

	it('rejects PDF uploads without a matching file signature through API configs', async () => {
		const ctx = createTestContext({
			auth: {
				capabilityMap: {
					calendar: 'view',
					personnel: 'operate',
					training: 'view',
					criticalTasks: 'view',
					onboarding: 'view',
					ratingScheme: 'view'
				},
				scopeSet: { kind: 'organization' }
			}
		});
		seedPersonnel(ctx);

		await expect(
			handleUseCaseRequest(
				_postConfig,
				ctx,
				{
					personnelId: PERSON_ID,
					title: 'Spoofed PDF',
					file: new File(['not a pdf'], 'spoofed.pdf', { type: 'application/pdf' })
				},
				() => createPersonnelArtifactDeliveryContext(ctx)
			)
		).rejects.toMatchObject({ status: 400 });
	});

	it('derives the Personnel id from the route param for form submissions', async () => {
		const formData = new FormData();
		formData.set('title', 'Inspection Worksheet');
		formData.set('file', new File([PDF_BYTES], 'inspection.pdf', { type: 'application/pdf' }));

		await expect(
			_postConfig.parseInput?.({
				params: { id: PERSON_ID },
				request: new Request('http://localhost', { method: 'POST', body: formData })
			} as never)
		).resolves.toMatchObject({
			personnelId: PERSON_ID,
			title: 'Inspection Worksheet'
		});
	});

	it('validates document archive and restore actions explicitly', async () => {
		const ctx = createTestContext({
			auth: {
				capabilityMap: {
					calendar: 'view',
					personnel: 'operate',
					training: 'view',
					criticalTasks: 'view',
					onboarding: 'view',
					ratingScheme: 'view'
				},
				scopeSet: { kind: 'organization' }
			}
		});
		seedPersonnel(ctx);
		ctx.store.seed('personnel_documents', [
			{
				id: DOCUMENT_ID,
				organization_id: ctx.auth.orgId,
				personnel_id: PERSON_ID,
				title: 'BLS Card',
				file_path: 'test-org/personnel/person-1/documents/bls.pdf',
				file_size_bytes: 5,
				content_type: 'application/pdf',
				uploaded_by: 'test-user',
				created_at: '2026-05-01T10:00:00Z',
				archived_at: null
			}
		]);

		const archived = (await handleUseCaseRequest(
			_patchConfig,
			ctx,
			{
				personnelId: PERSON_ID,
				documentId: DOCUMENT_ID,
				action: 'archive'
			},
			() => createPersonnelArtifactDeliveryContext(ctx)
		)) as { archivedAt: string | null };
		expect(archived.archivedAt).toBeTruthy();
		const restored = (await handleUseCaseRequest(
			_patchConfig,
			ctx,
			{
				personnelId: PERSON_ID,
				documentId: DOCUMENT_ID,
				action: 'restore'
			},
			() => createPersonnelArtifactDeliveryContext(ctx)
		)) as { archivedAt: string | null };
		expect(restored.archivedAt).toBeNull();
		await expect(
			handleUseCaseRequest(
				_patchConfig,
				ctx,
				{
					personnelId: PERSON_ID,
					documentId: DOCUMENT_ID,
					action: 'publish'
				},
				() => createPersonnelArtifactDeliveryContext(ctx)
			)
		).rejects.toMatchObject({ status: 400 });
	});
});
