import { describe, expect, it } from 'vitest';
import { createTestContext } from '$lib/server/adapters/testContext.test-support';
import { handleUseCaseRequest } from '$lib/server/adapters/httpAdapter';
import { _postConfig } from './+server';

function context(personnel: 'view' | 'operate' | 'configure' = 'operate') {
	const ctx = createTestContext({
		auth: {
			role: 'member',
			isPrivileged: false,
			scopeSet: { kind: 'organization' },
			capabilityMap: {
				personnel,
				calendar: 'none',
				training: 'none',
				criticalTasks: 'none',
				onboarding: 'none',
				ratingScheme: 'none'
			}
		}
	});
	ctx.store.seed('organization_rank_catalog', [{ organization_id: 'test-org', code: 'SGT', state: 'active' }]);
	ctx.store.seed('personnel', [
		{
			id: 'person-a',
			organization_id: 'test-org',
			rank: 'SGT',
			first_name: 'Jamie',
			last_name: 'Smith',
			group_id: null,
			mos: '68W',
			clinic_role: 'Medic',
			archived_at: null
		},
		{
			id: 'person-archived',
			organization_id: 'test-org',
			rank: 'SGT',
			first_name: 'Alex',
			last_name: 'Archived',
			group_id: null,
			mos: '68V',
			archived_at: '2026-10-01T00:00:00Z'
		}
	]);
	return ctx;
}

describe('POST /api/personnel/import', () => {
	it('lets a Personnel operator submit resolved creates and updates and returns saved rows', async () => {
		const ctx = context();
		const result = await handleUseCaseRequest(
			_postConfig,
			ctx,
			{
				records: [
					{ op: 'create', rank: 'SGT', firstName: 'New', lastName: 'Person' },
					{ op: 'update', personnelId: 'person-a', changes: { mos: '68V' } }
				]
			},
			() => ctx
		);
		expect(result).toMatchObject({
			created: [{ slug: 'person-new', rank: 'SGT', firstName: 'New', lastName: 'Person' }],
			updated: [{ id: 'person-a', mos: '68V', clinicRole: 'Medic' }],
			errors: []
		});
	});

	it('restores an archived Person for someone who can configure Personnel, and refuses the row for an operator', async () => {
		const records = [{ op: 'restore', personnelId: 'person-archived', changes: { mos: '68W' } }];

		const operator = context('operate');
		const refused = await handleUseCaseRequest(_postConfig, operator, { records }, () => operator);
		expect(refused).toMatchObject({ updated: [], errors: [{ kind: 'failed', index: 0 }] });
		await expect(operator.personnel.findById('person-archived')).resolves.toMatchObject({
			archivedAt: expect.any(String)
		});

		const configurer = context('configure');
		const restored = await handleUseCaseRequest(_postConfig, configurer, { records }, () => configurer);
		expect(restored).toMatchObject({
			updated: [{ id: 'person-archived', mos: '68W', archivedAt: null }],
			errors: []
		});
	});

	it('denies a viewer before decoding input or writing records', async () => {
		const ctx = context('view');
		await expect(handleUseCaseRequest(_postConfig, ctx, { records: 'invalid' }, () => ctx)).rejects.toMatchObject({
			status: 403
		});
		await expect(ctx.personnel.findById('person-a')).resolves.toMatchObject({ mos: '68W' });
	});

	it('returns a structured unconfirmed error when a create commits but its reply is lost', async () => {
		const ctx = context();
		const insert = ctx.personnel.createMany;
		ctx.personnel.createMany = async (rows) => {
			await insert(rows);
			throw new Error('Synthetic lost response');
		};
		const result = await handleUseCaseRequest(
			_postConfig,
			ctx,
			{
				records: [{ op: 'create', rank: 'SGT', firstName: 'New', lastName: 'Person' }]
			},
			() => ctx
		);
		expect(result).toMatchObject({ created: [], updated: [], errors: [{ kind: 'unconfirmed', index: 0 }] });
		await expect(ctx.personnel.findBySlug('person-new')).resolves.toMatchObject({
			firstName: 'New',
			lastName: 'Person'
		});
	});

	it('rejects 501 records through the route boundary', async () => {
		const ctx = context();
		await expect(
			handleUseCaseRequest(
				_postConfig,
				ctx,
				{
					records: Array.from({ length: 501 }, () => ({
						op: 'update',
						personnelId: 'person-a',
						changes: { mos: 'BAD' }
					}))
				},
				() => ctx
			)
		).rejects.toMatchObject({ status: 400 });
		await expect(ctx.personnel.findById('person-a')).resolves.toMatchObject({ mos: '68W' });
	});

	it('strips fields outside the create and update contracts before saving', async () => {
		const ctx = context();
		const result = await handleUseCaseRequest(
			_postConfig,
			ctx,
			{
				records: [
					{
						op: 'update',
						personnelId: 'person-a',
						changes: { mos: '68V', firstName: 'Overwritten', archivedAt: '2026-10-01', organizationId: 'other-org' }
					}
				]
			},
			() => ctx
		);
		expect(result).toMatchObject({
			created: [],
			updated: [{ id: 'person-a', firstName: 'Jamie', mos: '68V', archivedAt: null }],
			errors: []
		});
		await expect(ctx.personnel.findById('person-a')).resolves.toMatchObject({
			firstName: 'Jamie',
			mos: '68V',
			archivedAt: null
		});
	});
});
