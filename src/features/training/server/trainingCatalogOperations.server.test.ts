import { describe, expect, it, vi } from 'vitest';
import { fail } from '$lib/errors';
import { createWritePortsContext } from '$features/training/server/trainingPersistence.test-support.server';
import {
	createTrainingType,
	setTrainingTypeOrder,
	updateTrainingType,
	archiveTrainingType,
	readTrainingTypeUsage,
	deleteTrainingType,
	createTrainingView
} from './trainingCatalogOperations.server';
import { TRAINING_TYPE_ARCHIVED_MESSAGE, TRAINING_TYPE_HAS_RECORDS_MESSAGE } from './trainingPersistenceMapping.server';
import { trainingTypeDraftFrom, trainingTypeInputFromDraft } from '../utils/trainingTypeDraft';

const TARGETED_TYPE = '00000000-0000-4000-8000-00000000c001';
const REQUIRED_TYPE = '00000000-0000-4000-8000-00000000c002';

const NO_CONFIGURE = {
	role: 'member' as const,
	isPrivileged: false,
	capabilityMap: {
		calendar: 'none' as const,
		personnel: 'none' as const,
		training: 'operate' as const,
		criticalTasks: 'none' as const,
		onboarding: 'none' as const,
		ratingScheme: 'none' as const
	}
};

describe('Training catalog operations', () => {
	it('saves an empty Training type order without an audit entry, which the catalog would refuse', async () => {
		const ctx = createWritePortsContext();
		await expect(
			setTrainingTypeOrder(ctx, { trainingTypeIds: [], expectedTrainingTypeIds: [] })
		).resolves.toBeUndefined();
		expect(ctx.audit.events).toEqual([]);
	});

	describe('warning order', () => {
		it.each([
			{ warningDaysYellow: 30, warningDaysOrange: 30 },
			{ warningDaysYellow: 30, warningDaysOrange: 31 },
			{ warningDaysYellow: 30 },
			{ warningDaysOrange: 60 },
			{ warningDaysYellow: 30, warningDaysOrange: -5 },
			{ warningDaysYellow: 0, warningDaysOrange: -5 }
		])('rejects an invalid create including defaulted counterparts %j', async (warnings) => {
			const ctx = createWritePortsContext();
			await expect(createTrainingType(ctx, { name: 'Invalid', ...warnings })).rejects.toMatchObject({ status: 400 });
			expect(await ctx.trainingCatalog.listTypes()).toEqual([]);
		});

		it('keeps a legacy invalid type readable and permits edits that send neither warning', async () => {
			const ctx = createWritePortsContext();
			ctx.store.seed('training_types', [
				{
					id: REQUIRED_TYPE,
					organization_id: ctx.auth.orgId,
					name: 'Legacy',
					warning_days_yellow: 10,
					warning_days_orange: 20
				}
			]);
			expect(await ctx.trainingCatalog.listTypes()).toMatchObject([
				{ id: REQUIRED_TYPE, warningDaysYellow: 10, warningDaysOrange: 20 }
			]);
			await updateTrainingType(ctx, { id: REQUIRED_TYPE, color: '#123456' });
			expect(await ctx.trainingCatalog.listTypes()).toMatchObject([
				{ id: REQUIRED_TYPE, color: '#123456', warningDaysYellow: 10, warningDaysOrange: 20 }
			]);
			await expect(updateTrainingType(ctx, { id: REQUIRED_TYPE, warningDaysYellow: 15 })).rejects.toMatchObject({
				status: 400
			});
			await updateTrainingType(ctx, { id: REQUIRED_TYPE, warningDaysOrange: 5 });
			expect(await ctx.trainingCatalog.listTypes()).toMatchObject([
				{ id: REQUIRED_TYPE, warningDaysYellow: 10, warningDaysOrange: 5 }
			]);
		});

		it('renames a legacy never type through its draft without rewriting hidden warnings', async () => {
			const ctx = createWritePortsContext();
			await ctx.trainingCatalog.createType({
				name: 'Legacy never',
				expirationMonths: null,
				expirationDateOnly: false,
				warningDaysYellow: 10,
				warningDaysOrange: 20
			});
			const [saved] = await ctx.trainingCatalog.listTypes();
			const draft = trainingTypeDraftFrom(saved);
			draft.name = 'Renamed never';
			const { sortOrder: _sortOrder, ...fields } = trainingTypeInputFromDraft(draft, 'update');
			await updateTrainingType(ctx, { id: saved.id, ...fields });
			expect(await ctx.trainingCatalog.listTypes()).toMatchObject([
				{ id: saved.id, name: 'Renamed never', expirationMonths: null, warningDaysYellow: 10, warningDaysOrange: 20 }
			]);
		});

		it.each([false, true])(
			'rejects untouched legacy warnings that remain visible, card date %s',
			async (expirationDateOnly) => {
				const ctx = createWritePortsContext();
				const saved = await ctx.trainingCatalog.createType({
					name: 'Legacy visible',
					expirationMonths: 12,
					expirationDateOnly,
					warningDaysYellow: 10,
					warningDaysOrange: 20
				});
				await expect(
					updateTrainingType(ctx, {
						id: saved.id,
						...trainingTypeInputFromDraft(trainingTypeDraftFrom(saved), 'update')
					})
				).rejects.toMatchObject({ status: 400 });
				expect(await ctx.trainingCatalog.listTypes()).toMatchObject([
					{ id: saved.id, name: 'Legacy visible', warningDaysYellow: 10, warningDaysOrange: 20 }
				]);
			}
		);

		it('does not use another Organization warning values for a partial update', async () => {
			const ctx = createWritePortsContext();
			ctx.store.seed('training_types', [
				{
					id: REQUIRED_TYPE,
					organization_id: 'other-org',
					name: 'Foreign',
					warning_days_yellow: 60,
					warning_days_orange: 30
				}
			]);
			await expect(updateTrainingType(ctx, { id: REQUIRED_TYPE, warningDaysOrange: 20 })).rejects.toMatchObject({
				status: 404
			});
		});

		it('refuses to move a saved Training type outside the order command', async () => {
			const ctx = createWritePortsContext();
			const created = await createTrainingType(ctx, { name: 'CLS', sortOrder: 3 });
			await expect(updateTrainingType(ctx, { id: created.id, sortOrder: 0 })).rejects.toMatchObject({ status: 400 });
			expect(await ctx.trainingCatalog.listTypes()).toMatchObject([{ id: created.id, sortOrder: 3 }]);
		});

		it('requires configuration capability before reading a saved warning counterpart', async () => {
			const ctx = createWritePortsContext({ auth: NO_CONFIGURE });
			await expect(updateTrainingType(ctx, { id: REQUIRED_TYPE, warningDaysOrange: 20 })).rejects.toMatchObject({
				status: 403
			});
		});
	});

	it('skips the deletion side effects when the catalog refuses a type that has records', async () => {
		const base = createWritePortsContext();
		const ctx = {
			...base,
			trainingCatalog: {
				...base.trainingCatalog,
				deleteType: vi.fn(async () => fail(409, TRAINING_TYPE_HAS_RECORDS_MESSAGE))
			},
			notifyTrainingTypeDeleted: vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
		};

		await expect(deleteTrainingType(ctx, TARGETED_TYPE)).rejects.toMatchObject({
			status: 409,
			message: TRAINING_TYPE_HAS_RECORDS_MESSAGE
		});
		expect(ctx.trainingCatalog.deleteType).toHaveBeenCalledWith(TARGETED_TYPE);
		expect(ctx.notifyTrainingTypeDeleted).not.toHaveBeenCalled();
	});

	describe('archiving', () => {
		const recordFor = (ctx: ReturnType<typeof createWritePortsContext>, typeId: string) =>
			ctx.store.seed('personnel_trainings', [
				{ id: 'record-1', organization_id: ctx.auth.orgId, training_type_id: typeId }
			]);

		it('archives a type and keeps its records', async () => {
			const ctx = createWritePortsContext();
			const created = await createTrainingType(ctx, { name: 'CPR' });
			recordFor(ctx, created.id);

			const archived = await archiveTrainingType(ctx, { id: created.id, archived: true });

			expect(archived.archivedAt).toEqual(expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/));
			expect(await ctx.store.findMany('personnel_trainings', ctx.auth.orgId)).toHaveLength(1);
		});

		it.each([
			['a malformed id', { id: 'not-a-uuid', archived: true }],
			['a missing direction', { id: TARGETED_TYPE }],
			['an extra field', { id: TARGETED_TYPE, archived: true, archivedAt: '2030-01-01T00:00:00Z' }]
		])('rejects %s with 400', async (_case, input) => {
			const ctx = createWritePortsContext();

			await expect(archiveTrainingType(ctx, input)).rejects.toMatchObject({ status: 400 });
		});

		it('refuses someone without Training configure', async () => {
			const ctx = createWritePortsContext({ auth: NO_CONFIGURE });

			await expect(archiveTrainingType(ctx, { id: TARGETED_TYPE, archived: true })).rejects.toMatchObject({
				status: 403
			});
			await expect(readTrainingTypeUsage(ctx)).rejects.toMatchObject({ status: 403 });
		});

		it('refuses an update that sets archivedAt, so only the archive command changes it', async () => {
			const ctx = createWritePortsContext();
			const created = await createTrainingType(ctx, { name: 'CPR' });

			await expect(
				updateTrainingType(ctx, { id: created.id, archivedAt: '2030-01-01T00:00:00Z' })
			).rejects.toMatchObject({ status: 400 });
			expect((await ctx.trainingCatalog.listTypes())[0].archivedAt).toBeNull();
		});

		it('answers 409 when the catalog refuses an edit of a type that still exists, and 404 when it is gone', async () => {
			const base = createWritePortsContext();
			const created = await createTrainingType(base, { name: 'CPR' });
			await archiveTrainingType(base, { id: created.id, archived: true });
			const ctx = { ...base, trainingCatalog: { ...base.trainingCatalog, patchType: vi.fn(async () => null) } };

			await expect(updateTrainingType(ctx, { id: created.id, name: 'First Aid' })).rejects.toMatchObject({
				status: 409,
				message: TRAINING_TYPE_ARCHIVED_MESSAGE
			});
			await expect(updateTrainingType(ctx, { id: TARGETED_TYPE, name: 'First Aid' })).rejects.toMatchObject({
				status: 404
			});
		});
	});

	it('denies both catalog writes without configuration capability', async () => {
		const ctx = createWritePortsContext({ auth: NO_CONFIGURE });
		await expect(createTrainingType(ctx, { name: 'Denied' })).rejects.toMatchObject({ status: 403 });
		await expect(createTrainingView(ctx, { name: 'Denied' })).rejects.toMatchObject({ status: 403 });
		expect(await ctx.store.findMany('training_types', ctx.auth.orgId)).toEqual([]);
		expect(await ctx.store.findMany('training_views', ctx.auth.orgId)).toEqual([]);
		expect(ctx.audit.events.filter((event) => event.action === 'policy.denied')).toHaveLength(2);
	});
});
