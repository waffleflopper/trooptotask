import { groupCoverageForTest } from '$lib/access/test-support/groupCoverage';
import { describe, it, expect } from 'vitest';
import { createWritePortsContext } from '$features/onboarding/server/onboardingPersistence.test-support.server';
import type { CapabilityMap } from '$lib/access/memberAccessShape';
import {
	createOnboardingTemplate,
	createOnboardingTemplateStep,
	deleteOnboardingTemplate,
	deleteOnboardingTemplateStep,
	duplicateOnboardingTemplate,
	updateOnboardingTemplate,
	reorderOnboardingTemplateSteps,
	setDefaultOnboardingTemplate,
	updateOnboardingTemplateStep
} from './onboardingTemplateOperations.server';

const TMPL_ID = '00000000-0000-4000-a000-000000000001';
const REQUEST_ID = '00000000-0000-4000-a000-000000009001';

const TEMPLATE_1 = '00000000-0000-4000-8000-000000000010';
const MISSING_TEMPLATE = '00000000-0000-4000-8000-000000000011';
const FOREIGN_TEMPLATE = '00000000-0000-4000-8000-000000000012';
const MISSING_TRAINING = '00000000-0000-4000-8000-000000000013';
const FOREIGN_TRAINING = '00000000-0000-4000-8000-000000000014';
const CPR_TRAINING = '00000000-0000-4000-8000-000000000016';
const CPR_TRAINING_TYPE = '00000000-0000-4000-8000-000000000017';
const STEP_1 = '00000000-0000-4000-8000-000000000018';
const STEP_A = '00000000-0000-4000-8000-000000000019';
const STEP_B = '00000000-0000-4000-8000-00000000001a';
const STEP_C = '00000000-0000-4000-8000-00000000001b';
const STEP_PAPERWORK = '00000000-0000-4000-8000-00000000001c';
const STEP_TRAINING = '00000000-0000-4000-8000-00000000001d';

const operateOnlyCapabilityMap: CapabilityMap = {
	calendar: 'none',
	personnel: 'view',
	training: 'none',
	criticalTasks: 'none',
	onboarding: 'operate',
	ratingScheme: 'none'
};

describe('Onboarding configuration JSON shape admission', () => {
	it.each([null, [], 'not an object', 42])(
		'rejects non-object template and step commands with400 and no effects: %j',
		async (body) => {
			const ctx = configurationContext();
			for (const operation of [
				createOnboardingTemplate,
				updateOnboardingTemplate,
				createOnboardingTemplateStep,
				updateOnboardingTemplateStep
			]) {
				await expect(operation(ctx, body as never)).rejects.toMatchObject({ status: 400 });
			}
			expect(ctx.audit.events).toEqual([]);
		}
	);
});

describe('Onboarding declared JSON fields', () => {
	it.each([
		['description', 42],
		['stages', ['Filed', 42]],
		['trainingTypeId', 42]
	])('rejects an invalid %s rather than silently clearing or dropping values', async (field, value) => {
		const ctx = configurationContext();
		const before = await ctx.store.findMany('onboarding_template_steps', ctx.auth.orgId);
		const body = { id: STEP_1, templateId: TEMPLATE_1, name: 'Valid step', stepType: 'paperwork', [field]: value };
		await expect(createOnboardingTemplateStep(ctx, body)).rejects.toMatchObject({ status: 400 });
		await expect(updateOnboardingTemplateStep(ctx, body)).rejects.toMatchObject({ status: 400 });
		if (field === 'description') {
			await expect(createOnboardingTemplate(ctx, { name: 'Valid', description: value })).rejects.toMatchObject({
				status: 400
			});
			await expect(updateOnboardingTemplate(ctx, { id: TMPL_ID, description: value })).rejects.toMatchObject({
				status: 400
			});
		}
		expect(await ctx.store.findMany('onboarding_template_steps', ctx.auth.orgId)).toEqual(before);
		expect(ctx.audit.events).toEqual([]);
	});
});

describe('Onboarding Template Step CRUD', () => {
	it('rejects training steps without a Training Type', async () => {
		const ctx = configurationContext();

		await expect(
			createOnboardingTemplateStep(ctx, {
				templateId: TEMPLATE_1,
				name: 'CPR Certification',
				stepType: 'training',
				trainingTypeId: null,
				sortOrder: 2
			})
		).rejects.toMatchObject({ status: 400 });
	});
	it('refuses a second step of the same name in a template, by create, rename and move, and allows the same name in another template', async () => {
		const ctx = configurationContext();
		const conflict = { status: 409, message: 'This Onboarding template already has a step with that name.' };
		const sign = await createOnboardingTemplateStep(ctx, {
			templateId: TEMPLATE_1,
			name: 'Sign',
			stepType: 'checkbox'
		});
		const other = await createOnboardingTemplateStep(ctx, {
			templateId: TEMPLATE_1,
			name: 'Other',
			stepType: 'checkbox'
		});
		await expect(
			createOnboardingTemplateStep(ctx, { templateId: TEMPLATE_1, name: ' Sign ', stepType: 'checkbox' })
		).rejects.toMatchObject(conflict);
		await expect(updateOnboardingTemplateStep(ctx, { id: other.id, name: 'Sign' })).rejects.toMatchObject(conflict);
		await expect(updateOnboardingTemplateStep(ctx, { id: sign.id, name: 'Sign' })).resolves.toMatchObject({
			name: 'Sign'
		});
		await expect(
			createOnboardingTemplateStep(ctx, { templateId: TMPL_ID, name: 'Sign', stepType: 'checkbox' })
		).resolves.toMatchObject({
			name: 'Sign'
		});
		await expect(updateOnboardingTemplateStep(ctx, { id: sign.id, templateId: TMPL_ID })).rejects.toMatchObject(
			conflict
		);
		expect(await ctx.store.findMany('onboarding_template_steps', 'test-org')).toHaveLength(3);
	});
});

describe('Onboarding Template Step ordering', () => {
	it('reorders every step in a template as contiguous sort orders', async () => {
		const ctx = configurationContext();
		ctx.store.seed('onboarding_template_steps', [
			{
				id: STEP_A,
				template_id: TMPL_ID,
				name: 'A',
				step_type: 'checkbox',
				sort_order: 0,
				organization_id: 'test-org'
			},
			{
				id: STEP_B,
				template_id: TMPL_ID,
				name: 'B',
				step_type: 'checkbox',
				sort_order: 1,
				organization_id: 'test-org'
			},
			{
				id: STEP_C,
				template_id: TMPL_ID,
				name: 'C',
				step_type: 'checkbox',
				sort_order: 2,
				organization_id: 'test-org'
			}
		]);

		const result = await reorderOnboardingTemplateSteps(ctx, {
			templateId: TMPL_ID,
			orderedStepIds: [STEP_C, STEP_A, STEP_B]
		});

		expect(result.map((step) => ({ id: step.id, sortOrder: step.sortOrder }))).toEqual([
			{ id: STEP_C, sortOrder: 0 },
			{ id: STEP_A, sortOrder: 1 },
			{ id: STEP_B, sortOrder: 2 }
		]);
		expect(ctx.audit.events.at(-1)).toMatchObject({
			action: 'onboarding_template_step.reordered',
			resourceType: 'onboarding_template',
			resourceId: TMPL_ID,
			record: 'Ordered template',
			details: { count: 3 }
		});
	});

	it('rejects stale step ordering that omits a template step', async () => {
		const ctx = configurationContext();
		ctx.store.seed('onboarding_template_steps', [
			{
				id: STEP_A,
				template_id: TMPL_ID,
				name: 'A',
				step_type: 'checkbox',
				sort_order: 0,
				organization_id: 'test-org'
			},
			{
				id: STEP_B,
				template_id: TMPL_ID,
				name: 'B',
				step_type: 'checkbox',
				sort_order: 1,
				organization_id: 'test-org'
			}
		]);

		await expect(
			reorderOnboardingTemplateSteps(ctx, {
				templateId: TMPL_ID,
				orderedStepIds: [STEP_B]
			})
		).rejects.toMatchObject({ status: 409 });
	});

	it('rejects duplicate step IDs before applying sort updates', async () => {
		const ctx = configurationContext();
		ctx.store.seed('onboarding_template_steps', [
			{
				id: STEP_A,
				template_id: TMPL_ID,
				name: 'A',
				step_type: 'checkbox',
				sort_order: 0,
				organization_id: 'test-org'
			},
			{
				id: STEP_B,
				template_id: TMPL_ID,
				name: 'B',
				step_type: 'checkbox',
				sort_order: 1,
				organization_id: 'test-org'
			}
		]);

		await expect(
			reorderOnboardingTemplateSteps(ctx, {
				templateId: TMPL_ID,
				orderedStepIds: [STEP_A, STEP_A]
			})
		).rejects.toMatchObject({ status: 409 });

		const rows = await ctx.store.findMany<Record<string, unknown>>('onboarding_template_steps', 'test-org', {});
		expect(rows.map((row) => ({ id: row.id, sort_order: row.sort_order }))).toEqual([
			{ id: STEP_A, sort_order: 0 },
			{ id: STEP_B, sort_order: 1 }
		]);
	});

	it.each([{ groupIds: ['group-alpha'] }, { groupIds: [] }])(
		'rejects scoped configuration reordering for groups %j without changing order',
		async ({ groupIds }) => {
			const ctx = createWritePortsContext({
				auth: {
					role: 'member',
					isPrivileged: false,
					capabilityMap: { ...operateOnlyCapabilityMap, onboarding: 'configure' },
					scopeSet: groupCoverageForTest({ kind: 'groups', groupIds })
				}
			});
			ctx.store.seed('onboarding_template_steps', [
				{ id: STEP_A, template_id: TMPL_ID, sort_order: 0, organization_id: 'test-org' }
			]);
			await expect(
				reorderOnboardingTemplateSteps(ctx, { templateId: TMPL_ID, orderedStepIds: [STEP_A] })
			).rejects.toMatchObject({ status: 403 });
			expect(await ctx.store.findOne('onboarding_template_steps', 'test-org', { id: STEP_A })).toMatchObject({
				sort_order: 0
			});
		}
	);
});

describe('Onboarding Template deletion', () => {
	it('rejects template CRUD without Onboarding configure policy', async () => {
		const ctx = createWritePortsContext({
			auth: {
				role: 'member',
				isPrivileged: false,
				capabilityMap: operateOnlyCapabilityMap
			}
		});

		await expect(createOnboardingTemplate(ctx, { name: 'Blocked' })).rejects.toMatchObject({ status: 403 });
	});
});

describe('Onboarding Template duplication', () => {
	it('creates a distinct template and copies steps without mutating the source', async () => {
		const ctx = createWritePortsContext();
		ctx.store.seed('onboarding_templates', [
			{
				id: TMPL_ID,
				name: 'Standard Arrival',
				description: 'Default packet',
				organization_id: 'test-org',
				created_at: '2026-01-01T00:00:00.000Z'
			}
		]);
		ctx.store.seed('onboarding_template_steps', [
			{
				id: STEP_TRAINING,
				template_id: TMPL_ID,
				name: 'CPR Certification',
				description: 'Bring current card',
				step_type: 'training',
				training_type_id: CPR_TRAINING,
				stages: null,
				sort_order: 1,
				organization_id: 'test-org'
			},
			{
				id: STEP_PAPERWORK,
				template_id: TMPL_ID,
				name: 'Access Packet',
				description: 'Submit account paperwork',
				step_type: 'paperwork',
				training_type_id: null,
				stages: ['with soldier', 'submitted', 'access granted'],
				sort_order: 0,
				organization_id: 'test-org'
			}
		]);

		const result = await duplicateOnboardingTemplate(ctx, { templateId: TMPL_ID, requestId: REQUEST_ID });

		expect(result.template).toMatchObject({
			name: 'Standard Arrival Copy',
			description: 'Default packet'
		});
		expect(result.template.id).not.toBe(TMPL_ID);
		expect(result.templateSteps).toEqual([
			expect.objectContaining({
				templateId: result.template.id,
				name: 'Access Packet',
				description: 'Submit account paperwork',
				stepType: 'paperwork',
				trainingTypeId: null,
				stages: ['with soldier', 'submitted', 'access granted'],
				sortOrder: 0
			}),
			expect.objectContaining({
				templateId: result.template.id,
				name: 'CPR Certification',
				description: 'Bring current card',
				stepType: 'training',
				trainingTypeId: CPR_TRAINING,
				stages: null,
				sortOrder: 1
			})
		]);

		const sourceSteps = await ctx.store.findMany<Record<string, unknown>>('onboarding_template_steps', 'test-org', {
			template_id: TMPL_ID
		});
		expect(sourceSteps).toHaveLength(2);
		expect(sourceSteps.map((step) => step.id).sort()).toEqual([STEP_PAPERWORK, STEP_TRAINING]);
	});

	it('answers a repeated request with the first copy', async () => {
		const ctx = createWritePortsContext();
		ctx.store.seed('onboarding_templates', [{ id: TMPL_ID, name: 'Standard Arrival', organization_id: 'test-org' }]);

		const first = await duplicateOnboardingTemplate(ctx, { templateId: TMPL_ID, requestId: REQUEST_ID });
		const replay = await duplicateOnboardingTemplate(ctx, { templateId: TMPL_ID, requestId: REQUEST_ID });

		expect(replay).toEqual(first);
		expect((await ctx.onboardingCatalog.listTemplates()).map((template) => template.name)).toEqual([
			'Standard Arrival',
			'Standard Arrival Copy'
		]);
	});
});

function configurationContext() {
	const ctx = createWritePortsContext();
	ctx.store.seed('onboarding_templates', [
		{ id: TEMPLATE_1, name: 'Working template', organization_id: 'test-org' },
		{ id: TMPL_ID, name: 'Ordered template', organization_id: 'test-org' }
	]);
	ctx.store.seed('training_types', [{ id: CPR_TRAINING_TYPE, name: 'CPR', organization_id: 'test-org' }]);
	return ctx;
}

describe('Onboarding configuration admission', () => {
	const writes = [
		[
			'create template',
			(ctx: ReturnType<typeof createWritePortsContext>) => createOnboardingTemplate(ctx, { name: 'Denied' })
		],
		[
			'update template',
			(ctx: ReturnType<typeof createWritePortsContext>) =>
				updateOnboardingTemplate(ctx, { id: TMPL_ID, name: 'Denied' })
		],
		['delete template', (ctx: ReturnType<typeof createWritePortsContext>) => deleteOnboardingTemplate(ctx, TMPL_ID)],
		[
			'create step',
			(ctx: ReturnType<typeof createWritePortsContext>) =>
				createOnboardingTemplateStep(ctx, { templateId: TMPL_ID, name: 'Denied', stepType: 'checkbox' })
		],
		[
			'update step',
			(ctx: ReturnType<typeof createWritePortsContext>) =>
				updateOnboardingTemplateStep(ctx, { id: STEP_1, name: 'Denied' })
		],
		['delete step', (ctx: ReturnType<typeof createWritePortsContext>) => deleteOnboardingTemplateStep(ctx, STEP_1)],
		[
			'duplicate template',
			(ctx: ReturnType<typeof createWritePortsContext>) =>
				duplicateOnboardingTemplate(ctx, { templateId: TMPL_ID, requestId: REQUEST_ID })
		]
	] as const;
	it.each(writes)(
		'rejects %s for Group-scoped configurators and leaves configuration untouched',
		async (_name, write) => {
			const ctx = createWritePortsContext({
				auth: {
					role: 'member',
					isPrivileged: false,
					capabilityMap: { ...operateOnlyCapabilityMap, onboarding: 'configure' },
					scopeSet: groupCoverageForTest({ kind: 'groups', groupIds: ['group-alpha'] })
				}
			});
			ctx.store.seed('onboarding_templates', [{ id: TMPL_ID, name: 'Original', organization_id: 'test-org' }]);
			ctx.store.seed('onboarding_template_steps', [
				{
					id: STEP_1,
					template_id: TMPL_ID,
					name: 'Original step',
					step_type: 'checkbox',
					organization_id: 'test-org'
				}
			]);
			await expect(write(ctx)).rejects.toMatchObject({ status: 403 });
			expect(await ctx.store.findMany('onboarding_templates', 'test-org')).toMatchObject([
				{ id: TMPL_ID, name: 'Original' }
			]);
			expect(await ctx.store.findMany('onboarding_template_steps', 'test-org')).toMatchObject([
				{ id: STEP_1, name: 'Original step' }
			]);
		}
	);
	it.each([
		['missing-template', MISSING_TEMPLATE],
		['foreign-template', FOREIGN_TEMPLATE]
	])('rejects creation referencing %s before writing a step', async (_label, templateId) => {
		const ctx = configurationContext();
		ctx.store.seed('onboarding_templates', [{ id: FOREIGN_TEMPLATE, name: 'Private', organization_id: 'foreign-org' }]);
		await expect(
			createOnboardingTemplateStep(ctx, { templateId, name: 'Blocked', stepType: 'checkbox' })
		).rejects.toMatchObject({ status: 404 });
		expect(await ctx.store.findMany('onboarding_template_steps', 'test-org')).toEqual([]);
	});
	it.each([
		['missing-training', MISSING_TRAINING],
		['foreign-training', FOREIGN_TRAINING]
	])(
		'rejects Training reference %s for creation and update without changing saved steps',
		async (_label, trainingTypeId) => {
			const ctx = configurationContext();
			ctx.store.seed('training_types', [{ id: FOREIGN_TRAINING, name: 'Private', organization_id: 'foreign-org' }]);
			const step = await createOnboardingTemplateStep(ctx, {
				templateId: TEMPLATE_1,
				name: 'Original',
				stepType: 'checkbox'
			});
			const before = await ctx.store.findMany('onboarding_template_steps', 'test-org');
			await expect(
				createOnboardingTemplateStep(ctx, {
					templateId: TEMPLATE_1,
					name: 'Blocked',
					stepType: 'training',
					trainingTypeId
				})
			).rejects.toMatchObject({ status: 400 });
			await expect(
				updateOnboardingTemplateStep(ctx, { id: step.id, stepType: 'training', trainingTypeId })
			).rejects.toMatchObject({ status: 400 });
			expect(await ctx.store.findMany('onboarding_template_steps', 'test-org')).toEqual(before);
		}
	);
	it('normalizes a partial reference edit using the saved step type', async () => {
		const ctx = configurationContext();
		const checkbox = await createOnboardingTemplateStep(ctx, {
			templateId: TEMPLATE_1,
			name: 'Checkbox',
			stepType: 'checkbox'
		});
		await expect(
			updateOnboardingTemplateStep(ctx, { id: checkbox.id, trainingTypeId: FOREIGN_TRAINING, stages: ['Unused'] })
		).resolves.toMatchObject({ stepType: 'checkbox', trainingTypeId: null, stages: null });
		const training = await createOnboardingTemplateStep(ctx, {
			templateId: TEMPLATE_1,
			name: 'Training',
			stepType: 'training',
			trainingTypeId: CPR_TRAINING_TYPE
		});
		await expect(
			updateOnboardingTemplateStep(ctx, { id: training.id, trainingTypeId: FOREIGN_TRAINING })
		).rejects.toMatchObject({ status: 400 });
		expect(await ctx.store.findOne('onboarding_template_steps', 'test-org', { id: training.id })).toMatchObject({
			training_type_id: CPR_TRAINING_TYPE
		});
	});
	it('rejects reparenting a step to a foreign template without changing it', async () => {
		const ctx = configurationContext();
		const step = await createOnboardingTemplateStep(ctx, {
			templateId: TEMPLATE_1,
			name: 'Original',
			stepType: 'checkbox'
		});
		ctx.store.seed('onboarding_templates', [{ id: FOREIGN_TEMPLATE, name: 'Private', organization_id: 'foreign-org' }]);
		await expect(
			updateOnboardingTemplateStep(ctx, { id: step.id, templateId: FOREIGN_TEMPLATE })
		).rejects.toMatchObject({ status: 404 });
		expect(await ctx.store.findOne('onboarding_template_steps', 'test-org', { id: step.id })).toMatchObject({
			template_id: TEMPLATE_1
		});
	});
});

describe('Default onboarding template', () => {
	const SECOND_TEMPLATE = '00000000-0000-4000-8000-0000000000a2';
	const configurator = { role: 'member', isPrivileged: false } as const;

	function defaults(ctx: ReturnType<typeof configurationContext>) {
		return ctx.onboardingCatalog
			.listTemplates()
			.then((templates) => templates.filter((template) => template.isDefault).map((template) => template.name));
	}

	function twoTemplates(auth?: Parameters<typeof createWritePortsContext>[0]) {
		const ctx = createWritePortsContext(auth);
		ctx.store.seed('onboarding_templates', [
			{ id: TEMPLATE_1, name: 'Working template', organization_id: 'test-org' },
			{ id: SECOND_TEMPLATE, name: 'Second template', organization_id: 'test-org' }
		]);
		return ctx;
	}

	it('starts with no default, makes one, and moves it to another template', async () => {
		const ctx = twoTemplates();
		expect(await defaults(ctx)).toEqual([]);

		await expect(setDefaultOnboardingTemplate(ctx, { templateId: TEMPLATE_1 })).resolves.toEqual({
			templateId: TEMPLATE_1
		});
		expect(await defaults(ctx)).toEqual(['Working template']);

		await setDefaultOnboardingTemplate(ctx, { templateId: SECOND_TEMPLATE });
		expect(await defaults(ctx)).toEqual(['Second template']);
	});

	it('refuses a member who may configure templates but is not an owner or admin, and changes nothing', async () => {
		const ctx = twoTemplates({
			auth: { ...configurator, capabilityMap: { ...operateOnlyCapabilityMap, onboarding: 'configure' } }
		});

		await expect(setDefaultOnboardingTemplate(ctx, { templateId: TEMPLATE_1 })).rejects.toMatchObject({ status: 403 });
		expect(await defaults(ctx)).toEqual([]);
	});

	it('refuses a member without Onboarding configure', async () => {
		const ctx = twoTemplates({ auth: { ...configurator, capabilityMap: operateOnlyCapabilityMap } });

		await expect(setDefaultOnboardingTemplate(ctx, { templateId: TEMPLATE_1 })).rejects.toMatchObject({ status: 403 });
	});

	it('answers an unknown template with 404 and a malformed id with 400, leaving the default in place', async () => {
		const ctx = twoTemplates();
		await setDefaultOnboardingTemplate(ctx, { templateId: TEMPLATE_1 });

		await expect(setDefaultOnboardingTemplate(ctx, { templateId: MISSING_TEMPLATE })).rejects.toMatchObject({
			status: 404
		});
		await expect(setDefaultOnboardingTemplate(ctx, { templateId: 'not-a-uuid' })).rejects.toMatchObject({
			status: 400
		});
		expect(await defaults(ctx)).toEqual(['Working template']);
	});
});
