import { createPersonnelArtifactDeliveryContext } from '$lib/server/adapters/personnelRequestContexts.server';
import { describe, expect, it } from 'vitest';
import { createTestContext } from '$lib/server/adapters/testContext.test-support';
import { handleUseCaseRequest } from '$lib/server/adapters/httpAdapter';
import { _getConfig, _postConfig } from './+server';
import { _patchConfig } from './[recordId]/+server';

const PERSON_ID = '00000000-0000-4000-8000-0000000000a1';
const RECORD_ID = '00000000-0000-4000-8000-0000000000c1';

function seedPersonnel(ctx: ReturnType<typeof createTestContext>) {
	ctx.store.seed('personnel', [{ id: PERSON_ID, organization_id: ctx.auth.orgId, group_id: null }]);
}

describe('/api/personnel/[id]/counseling-records', () => {
	it('creates and lists counseling uploads through API configs', async () => {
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
				dateConducted: '2026-05-01',
				title: 'Event-oriented counseling',
				summary: '',
				file: new File(['%PDF-1.7\napi upload'], 'event.pdf', { type: 'application/pdf' })
			},
			() => createPersonnelArtifactDeliveryContext(ctx)
		);
		const records = await handleUseCaseRequest(_getConfig, ctx, { personnelId: PERSON_ID }, () =>
			createPersonnelArtifactDeliveryContext(ctx)
		);

		expect(created.title).toBe('Event-oriented counseling');
		expect(records).toHaveLength(1);
	});

	it('requires Personnel configure capability for sensitive counseling reads', async () => {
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

	it('reads the page the query asks for and refuses one it cannot parse', async () => {
		const parse = (query: string) =>
			_getConfig.parseInput?.({
				params: { id: PERSON_ID },
				url: new URL(`http://localhost/records${query}`)
			} as never);

		await expect(parse('')).resolves.toEqual({ personnelId: PERSON_ID, limit: 25, offset: 0 });
		await expect(parse('?limit=10&offset=30')).resolves.toEqual({ personnelId: PERSON_ID, limit: 10, offset: 30 });
		for (const bad of ['?limit=0', '?limit=101', '?limit=-1', '?offset=-5', '?offset=1.5', '?limit=ten'])
			await expect(parse(bad)).rejects.toMatchObject({ status: 400 });
	});

	it('derives the Personnel id from the route param for form submissions', async () => {
		const formData = new FormData();
		formData.set('dateConducted', '2026-05-01');
		formData.set('title', 'Route id counseling');
		formData.set('summary', 'Short summary');
		formData.set('conductedBy', 'SSG Alvarez');
		formData.set('file', new File(['%PDF-1.7\nroute upload'], 'route.pdf', { type: 'application/pdf' }));

		await expect(
			_postConfig.parseInput?.({
				params: { id: PERSON_ID },
				request: new Request('http://localhost', { method: 'POST', body: formData })
			} as never)
		).resolves.toMatchObject({
			personnelId: PERSON_ID,
			title: 'Route id counseling',
			summary: 'Short summary',
			conductedBy: 'SSG Alvarez'
		});
	});

	it('validates counseling archive and restore actions explicitly', async () => {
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
		ctx.store.seed('counseling_records', [
			{
				id: RECORD_ID,
				organization_id: ctx.auth.orgId,
				personnel_id: PERSON_ID,
				date_conducted: '2026-05-01',
				title: 'Event-oriented counseling',
				uploaded_by: 'test-user',
				file_path: 'test-org/counseling-records/person-1/event.pdf',
				created_at: '2026-05-01T10:00:00Z',
				archived_at: null
			}
		]);

		const archived = (await handleUseCaseRequest(
			_patchConfig,
			ctx,
			{
				personnelId: PERSON_ID,
				recordId: RECORD_ID,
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
				recordId: RECORD_ID,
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
					recordId: RECORD_ID,
					action: 'publish'
				},
				() => createPersonnelArtifactDeliveryContext(ctx)
			)
		).rejects.toMatchObject({ status: 400 });
	});
});
