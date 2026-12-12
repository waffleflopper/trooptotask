import { describe, expect, it, vi } from 'vitest';
import { fail } from '$lib/errors';
import { createTestContext } from '$features/training/server/trainingPersistence.test-support.server';
import { handleUseCaseRequest } from '$lib/server/adapters/httpAdapter';
import { _putConfig } from './+server';

const PERSON = '00000000-0000-4000-8000-000000006001';
const SECOND_PERSON = '00000000-0000-4000-8000-000000006002';
const EXEMPTIBLE_TYPE = '00000000-0000-4000-8000-000000006003';

function seededContext(auth?: Parameters<typeof createTestContext>[0]) {
	const ctx = createTestContext(auth);
	const orgId = ctx.auth.orgId;
	ctx.store.seed('training_types', [
		{ id: EXEMPTIBLE_TYPE, organization_id: orgId, can_be_exempted: true, exempt_personnel_ids: [SECOND_PERSON] }
	]);
	const put = (typeId: string, personnelId: string, exempt: unknown) =>
		handleUseCaseRequest(_putConfig, ctx, { typeId, personnelId, exempt }, () => ctx);
	const exemptIds = async (typeId: string) =>
		(await ctx.store.findOne<{ exempt_personnel_ids: string[] }>('training_types', orgId, { id: typeId }))
			?.exempt_personnel_ids;
	return { ctx, put, exemptIds };
}

describe('PUT /api/training-types/[typeId]/exemptions/[personnelId]', () => {
	it.each([true, false])('hands the choice %s to the catalog and answers with it', async (exempt) => {
		const { ctx, put } = seededContext();
		const setPersonExemption = vi.spyOn(ctx.trainingCatalog, 'setPersonExemption').mockResolvedValue(undefined);

		expect(await put(EXEMPTIBLE_TYPE, PERSON, exempt)).toEqual({ exempt });

		expect(setPersonExemption).toHaveBeenCalledExactlyOnceWith(EXEMPTIBLE_TYPE, PERSON, exempt);
	});

	it.each([
		[409, 'This Training type does not allow exemptions'],
		[404, 'This Training type is no longer available'],
		[404, 'Personnel not found']
	])('passes the catalog refusal %s %s through', async (status, message) => {
		const { ctx, put } = seededContext();
		vi.spyOn(ctx.trainingCatalog, 'setPersonExemption').mockImplementation(async () => fail(status, message));

		await expect(put(EXEMPTIBLE_TYPE, PERSON, true)).rejects.toMatchObject({ status, message });
	});

	it.each([
		['a missing choice', EXEMPTIBLE_TYPE, undefined],
		['a malformed type id', 'not-a-type', true]
	])('answers 400 for %s and changes nothing', async (_label, typeId, exempt) => {
		const { put, exemptIds } = seededContext();

		await expect(put(typeId, PERSON, exempt)).rejects.toMatchObject({ status: 400 });
		expect(await exemptIds(EXEMPTIBLE_TYPE)).toEqual([SECOND_PERSON]);
	});

	it('refuses a Training operator and leaves the exemptions unchanged', async () => {
		const { put, exemptIds } = seededContext({
			auth: {
				role: 'member',
				isPrivileged: false,
				capabilityMap: {
					calendar: 'none',
					personnel: 'none',
					training: 'operate',
					criticalTasks: 'none',
					onboarding: 'none',
					ratingScheme: 'none'
				}
			}
		});

		await expect(put(EXEMPTIBLE_TYPE, PERSON, true)).rejects.toMatchObject({ status: 403 });
		expect(await exemptIds(EXEMPTIBLE_TYPE)).toEqual([SECOND_PERSON]);
	});
});
