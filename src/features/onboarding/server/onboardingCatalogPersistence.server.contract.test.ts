import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { CapabilityLevel } from '$lib/access/memberAccessShape';
import { disposableSupabase, must, type DisposableSupabase } from '$lib/access/test-support/disposableSupabase.server';
import type { SupabaseClient } from '$lib/server/database';
import type { TablesInsert } from '$lib/server/database.types';
import { createSupabaseOnboardingCatalogPersistence } from './onboardingCatalogPersistence.server';
import { STEP_NAME_EXISTS_MESSAGE, TEMPLATE_NAME_EXISTS_MESSAGE } from './onboardingPersistenceMapping.server';

type StepRow = Omit<TablesInsert<'onboarding_template_steps'>, 'organization_id' | 'template_id'>;

const NO_CONFIGURE = 'Onboarding configuration is not allowed';
const NO_DEFAULT = 'Only an Organization admin can set the default onboarding template';
const NOT_FOUND = 'Onboarding template not found';
const ORDER_MISMATCH = 'Step order does not match the selected onboarding template';

let db: DisposableSupabase;

beforeAll(() => {
	db = disposableSupabase();
});

const uniqueName = (label = 'Template') => `${label} ${randomUUID()}`;

async function catalogOrganization() {
	const orgId = await db.createOrganization();
	const members = new Map<string, Promise<SupabaseClient>>();

	function memberAt(level: CapabilityLevel, role: 'member' | 'admin' = 'member') {
		const key = `${role}:${level}`;
		if (!members.has(key)) members.set(key, db.signInMember(orgId, { lane: 'onboarding', level, role }));
		return members.get(key)!;
	}

	async function seedTemplate(row: Partial<TablesInsert<'onboarding_templates'>> = {}) {
		const { id } = await must(
			db.service
				.from('onboarding_templates')
				.insert({ name: uniqueName(), ...row, organization_id: orgId })
				.select('id')
				.single()
		);
		return id;
	}

	async function seedSteps(templateId: string, rows: StepRow[]) {
		const saved = await must(
			db.service
				.from('onboarding_template_steps')
				.insert(rows.map((row) => ({ ...row, organization_id: orgId, template_id: templateId })))
				.select('id')
		);
		return saved.map(({ id }) => id);
	}

	async function seedStep(templateId: string, row: Partial<StepRow> = {}) {
		const [id] = await seedSteps(templateId, [{ name: uniqueName('Step'), step_type: 'checkbox', ...row }]);
		return id;
	}

	async function seedTrainingType() {
		const { id } = await must(
			db.service
				.from('training_types')
				.insert({ organization_id: orgId, name: uniqueName('Type') })
				.select('id')
				.single()
		);
		return id;
	}

	async function seedPacket(templateId: string, stepId: string) {
		const { id: personnelId } = await must(
			db.service
				.from('personnel')
				.insert({
					organization_id: orgId,
					rank: 'SGT',
					first_name: 'Contract',
					last_name: 'Person',
					slug: `contract-${randomUUID()}`
				})
				.select('id')
				.single()
		);
		const { id } = await must(
			db.service
				.from('personnel_onboardings')
				.insert({ organization_id: orgId, personnel_id: personnelId, template_id: templateId })
				.select('id')
				.single()
		);
		const { id: progressId } = await must(
			db.service
				.from('onboarding_step_progress')
				.insert({
					organization_id: orgId,
					onboarding_id: id,
					template_step_id: stepId,
					step_name: 'Copied',
					step_type: 'checkbox'
				})
				.select('id')
				.single()
		);
		return { packetId: id, progressId };
	}

	return {
		orgId,
		memberAt,
		seedTemplate,
		seedSteps,
		seedStep,
		seedTrainingType,
		seedPacket,
		async catalog(level: CapabilityLevel, role: 'member' | 'admin' = 'member') {
			return createSupabaseOnboardingCatalogPersistence(await memberAt(level, role), orgId);
		},
		async storedTemplate(id: string) {
			return must(db.service.from('onboarding_templates').select('*').eq('id', id).maybeSingle());
		},
		async storedStep(id: string) {
			return must(db.service.from('onboarding_template_steps').select('*').eq('id', id).maybeSingle());
		},
		async storedSteps(templateId: string) {
			return must(
				db.service
					.from('onboarding_template_steps')
					.select('id, name, sort_order')
					.eq('template_id', templateId)
					.order('sort_order')
			);
		},
		async templateIds() {
			return (await must(db.service.from('onboarding_templates').select('id').eq('organization_id', orgId))).map(
				(row) => row.id
			);
		}
	};
}

const checkbox = (name: string, sortOrder = 0): StepRow => ({ name, step_type: 'checkbox', sort_order: sortOrder });

describe('Onboarding templates in Postgres', () => {
	it('creates a template in its own Organization with the database defaults', async () => {
		const org = await catalogOrganization();
		const catalog = await org.catalog('configure');

		const plain = await catalog.createTemplate({ name: 'Arrival', description: null });
		const described = await catalog.createTemplate({ name: 'Departure', description: 'Out-processing' });

		expect(plain).toEqual({
			id: expect.any(String),
			orgId: org.orgId,
			name: 'Arrival',
			description: null,
			createdAt: expect.any(String),
			isDefault: false
		});
		expect(described).toMatchObject({ name: 'Departure', description: 'Out-processing', isDefault: false });
		expect(await org.storedTemplate(plain.id)).toMatchObject({ organization_id: org.orgId, is_default: false });
	});

	it('refuses a second template with the same name, on create and on rename, in one Organization only', async () => {
		const org = await catalogOrganization();
		const other = await catalogOrganization();
		const catalog = await org.catalog('configure');
		const arrival = await catalog.createTemplate({ name: 'Arrival', description: null });
		const taken = { status: 409, message: TEMPLATE_NAME_EXISTS_MESSAGE };

		await expect(catalog.createTemplate({ name: 'Arrival', description: null })).rejects.toMatchObject(taken);
		const lower = await catalog.createTemplate({ name: 'arrival', description: null });
		await expect(catalog.updateTemplate(lower.id, { name: 'Arrival' })).rejects.toMatchObject(taken);
		expect((await catalog.updateTemplate(arrival.id, { name: 'Arrival', description: 'Same name' })).description).toBe(
			'Same name'
		);
		expect(
			await (await other.catalog('configure')).createTemplate({ name: 'Arrival', description: null })
		).toMatchObject({ name: 'Arrival' });

		expect((await catalog.findTemplateByName('Arrival'))?.id).toBe(arrival.id);
		expect((await catalog.findTemplateByName('arrival'))?.id).toBe(lower.id);
		expect(await catalog.findTemplateByName('ARRIVAL')).toBeNull();
		expect((await org.storedTemplate(lower.id))?.name).toBe('arrival');
	});

	it('patches only the fields it is given, clears a description with null, and refuses a missing or foreign template', async () => {
		const org = await catalogOrganization();
		const other = await catalogOrganization();
		const catalog = await org.catalog('configure');
		const id = await org.seedTemplate({ name: 'Arrival', description: 'Keep' });
		const foreign = await other.seedTemplate({ name: 'Foreign', description: 'Theirs' });

		expect(await catalog.updateTemplate(id, { name: 'Renamed' })).toMatchObject({
			id,
			name: 'Renamed',
			description: 'Keep'
		});
		expect(await catalog.updateTemplate(id, { description: null })).toMatchObject({
			name: 'Renamed',
			description: null
		});
		await expect(catalog.updateTemplate(randomUUID(), { name: 'Nobody' })).rejects.toThrow();
		await expect(catalog.updateTemplate(foreign, { name: 'Taken over' })).rejects.toThrow();
		expect((await other.storedTemplate(foreign))?.name).toBe('Foreign');
	});

	it('lists every template past one page by name then id, and none from another Organization', async () => {
		const org = await catalogOrganization();
		const other = await catalogOrganization();
		const catalog = await org.catalog('view');
		expect(await catalog.hasAnyTemplate()).toBe(false);
		const names = Array.from({ length: 1001 }, (_, index) => `Template ${String(index).padStart(4, '0')}`);
		await must(
			db.service.from('onboarding_templates').insert(names.map((name) => ({ name, organization_id: org.orgId })))
		);
		await other.seedTemplate({ name: 'Aardvark' });

		expect((await catalog.listTemplates()).map((template) => template.name)).toEqual(names);
		expect(await catalog.hasAnyTemplate()).toBe(true);
		expect(await (await other.catalog('view')).hasAnyTemplate()).toBe(true);
	});

	it('finds a template or step by id, name and template, and nothing for a missing or foreign one', async () => {
		const org = await catalogOrganization();
		const other = await catalogOrganization();
		const catalog = await org.catalog('view');
		const templateId = await org.seedTemplate({ name: 'Arrival' });
		const stepId = await org.seedStep(templateId, { name: 'Paperwork' });
		const foreignTemplate = await other.seedTemplate({ name: 'Arrival' });
		const foreignStep = await other.seedStep(foreignTemplate, { name: 'Paperwork' });

		expect((await catalog.findTemplate(templateId))?.name).toBe('Arrival');
		expect((await catalog.findStep(stepId))?.name).toBe('Paperwork');
		expect((await catalog.findStepByTemplateAndName(templateId, 'Paperwork'))?.id).toBe(stepId);
		expect(await catalog.findStepByTemplateAndName(templateId, 'Missing')).toBeNull();
		expect(await catalog.findStepByTemplateAndName(foreignTemplate, 'Paperwork')).toBeNull();
		expect(await catalog.findTemplate(foreignTemplate)).toBeNull();
		expect(await catalog.findStep(foreignStep)).toBeNull();
		expect(await catalog.findTemplate(randomUUID())).toBeNull();
		expect(await catalog.findStep(randomUUID())).toBeNull();
	});
});

describe('Onboarding default template in Postgres', () => {
	it('names one default at a time, moves it, and clears it with null', async () => {
		const org = await catalogOrganization();
		const admin = await org.catalog('configure', 'admin');
		const first = await org.seedTemplate();
		const second = await org.seedTemplate();
		const defaults = async () =>
			(await admin.listTemplates()).filter((template) => template.isDefault).map((template) => template.id);

		await admin.setDefaultTemplate(first);
		expect(await defaults()).toEqual([first]);
		await admin.setDefaultTemplate(first);
		expect(await defaults()).toEqual([first]);
		await admin.setDefaultTemplate(second);
		expect(await defaults()).toEqual([second]);
		await admin.setDefaultTemplate(null);
		expect(await defaults()).toEqual([]);
	});

	it('answers 404 for a missing or foreign template and keeps the saved default', async () => {
		const org = await catalogOrganization();
		const other = await catalogOrganization();
		const admin = await org.catalog('configure', 'admin');
		const saved = await org.seedTemplate();
		await admin.setDefaultTemplate(saved);

		await expect(admin.setDefaultTemplate(randomUUID())).rejects.toMatchObject({ status: 404, message: NOT_FOUND });
		await expect(admin.setDefaultTemplate(await other.seedTemplate())).rejects.toMatchObject({
			status: 404,
			message: NOT_FOUND
		});
		expect((await org.storedTemplate(saved))?.is_default).toBe(true);
	});

	it('lets only an Organization admin choose it, and a configurer cannot write the flag directly', async () => {
		const org = await catalogOrganization();
		const id = await org.seedTemplate();
		const defaultId = await org.seedTemplate({ is_default: true });

		for (const level of ['configure', 'operate', 'view'] as const) {
			await expect((await org.catalog(level)).setDefaultTemplate(id)).rejects.toMatchObject({
				status: 403,
				message: NO_DEFAULT
			});
		}
		await expect((await org.catalog('configure')).setDefaultTemplate(null)).rejects.toMatchObject({ status: 403 });
		expect((await org.storedTemplate(defaultId))?.is_default).toBe(true);
		expect((await org.storedTemplate(id))?.is_default).toBe(false);

		const configurer = await org.memberAt('configure');
		const update = await configurer.from('onboarding_templates').update({ is_default: true }).eq('id', id);
		const insert = await configurer
			.from('onboarding_templates')
			.insert({ organization_id: org.orgId, name: uniqueName(), is_default: true });
		expect(update.error?.code).toBe('42501');
		expect(insert.error?.code).toBe('42501');
		expect((await org.storedTemplate(id))?.is_default).toBe(false);

		const created = await (await org.catalog('configure')).createTemplate({ name: 'Plain', description: null });
		expect(created.isDefault).toBe(false);
	});
});

describe('Onboarding template duplication in Postgres', () => {
	it('copies a template with its steps renumbered from zero, and names the copy after its source', async () => {
		const org = await catalogOrganization();
		const catalog = await org.catalog('configure');
		const typeId = await org.seedTrainingType();
		const source = await org.seedTemplate({ name: 'Arrival', description: 'First week' });
		const [late, early, middle] = await org.seedSteps(source, [
			{ name: 'Late', step_type: 'checkbox', sort_order: 9 },
			{ name: 'Early', step_type: 'paperwork', stages: ['Issued', 'Filed'], sort_order: 2 },
			{ name: 'Middle', step_type: 'training', training_type_id: typeId, sort_order: 5 }
		]);

		const copy = await catalog.duplicateTemplate(source, randomUUID());

		expect(copy.created).toBe(true);
		expect(copy.template).toMatchObject({ name: 'Arrival Copy', description: 'First week', isDefault: false });
		expect(copy.template.id).not.toBe(source);
		expect(copy.steps.map((step) => [step.name, step.sortOrder, step.stepType])).toEqual([
			['Early', 0, 'paperwork'],
			['Middle', 1, 'training'],
			['Late', 2, 'checkbox']
		]);
		expect(copy.steps[0].stages).toEqual(['Issued', 'Filed']);
		expect(copy.steps[1].trainingTypeId).toBe(typeId);
		expect(copy.steps.every((step) => ![late, early, middle].includes(step.id))).toBe(true);
		expect((await org.storedSteps(source)).map((step) => step.sort_order)).toEqual([2, 5, 9]);
	});

	it('numbers further copies of one source, and answers a repeated request with the same copy', async () => {
		const org = await catalogOrganization();
		const catalog = await org.catalog('configure');
		const source = await org.seedTemplate({ name: 'Arrival' });
		await org.seedStep(source, { name: 'Only step' });
		const request = randomUUID();

		const first = await catalog.duplicateTemplate(source, request);
		const repeated = await catalog.duplicateTemplate(source, request);
		const second = await catalog.duplicateTemplate(source, randomUUID());
		const third = await catalog.duplicateTemplate(source, randomUUID());

		expect(repeated.created).toBe(false);
		expect(repeated.template.id).toBe(first.template.id);
		expect(repeated.steps.map((step) => step.id)).toEqual(first.steps.map((step) => step.id));
		expect([first, second, third].map((copy) => copy.template.name)).toEqual([
			'Arrival Copy',
			'Arrival Copy 2',
			'Arrival Copy 3'
		]);
		expect(await org.templateIds()).toHaveLength(4);
	});

	it('refuses a request id used for another template or whose copy was deleted, with 409', async () => {
		const org = await catalogOrganization();
		const catalog = await org.catalog('configure');
		const source = await org.seedTemplate();
		const another = await org.seedTemplate();
		const request = randomUUID();
		const copy = await catalog.duplicateTemplate(source, request);

		await expect(catalog.duplicateTemplate(another, request)).rejects.toMatchObject({
			status: 409,
			message: 'This duplicate request was made for another template'
		});
		expect(await catalog.deleteTemplate(copy.template.id)).toBe(true);
		await expect(catalog.duplicateTemplate(source, request)).rejects.toMatchObject({
			status: 409,
			message: 'The copy from this request was deleted'
		});
	});

	it('answers 404 for a missing or foreign source, 400 for a malformed request id, and refuses a non-configurer with 403', async () => {
		const org = await catalogOrganization();
		const other = await catalogOrganization();
		const catalog = await org.catalog('configure');
		const source = await org.seedTemplate();
		const before = await org.templateIds();

		await expect(catalog.duplicateTemplate(randomUUID(), randomUUID())).rejects.toMatchObject({
			status: 404,
			message: NOT_FOUND
		});
		await expect(catalog.duplicateTemplate(await other.seedTemplate(), randomUUID())).rejects.toMatchObject({
			status: 404
		});
		await expect(catalog.duplicateTemplate(source, 'not-a-uuid')).rejects.toMatchObject({ status: 400 });
		for (const level of ['operate', 'view'] as const) {
			await expect((await org.catalog(level)).duplicateTemplate(source, randomUUID())).rejects.toMatchObject({
				status: 403,
				message: NO_CONFIGURE
			});
		}
		expect(await org.templateIds()).toEqual(before);
	});
});

describe('Onboarding template deletion in Postgres', () => {
	it('deletes a template with its steps, and leaves started packets without a template or a step link', async () => {
		const org = await catalogOrganization();
		const catalog = await org.catalog('configure');
		const templateId = await org.seedTemplate();
		const stepId = await org.seedStep(templateId);
		const { packetId, progressId } = await org.seedPacket(templateId, stepId);

		expect(await catalog.deleteTemplate(templateId)).toBe(true);

		expect(await org.storedTemplate(templateId)).toBeNull();
		expect(await org.storedStep(stepId)).toBeNull();
		const packet = await must(
			db.service.from('personnel_onboardings').select('id, template_id').eq('id', packetId).single()
		);
		const progress = await must(
			db.service.from('onboarding_step_progress').select('id, template_step_id').eq('id', progressId).single()
		);
		expect(packet.template_id).toBeNull();
		expect(progress.template_step_id).toBeNull();
	});

	it('answers false for a template that is already gone, missing or foreign, and keeps the foreign one', async () => {
		const org = await catalogOrganization();
		const other = await catalogOrganization();
		const catalog = await org.catalog('configure');
		const id = await org.seedTemplate();
		const foreign = await other.seedTemplate();

		expect(await catalog.deleteTemplate(id)).toBe(true);
		expect(await catalog.deleteTemplate(id)).toBe(false);
		expect(await catalog.deleteTemplate(randomUUID())).toBe(false);
		expect(await catalog.deleteTemplate(foreign)).toBe(false);
		expect(await other.storedTemplate(foreign)).not.toBeNull();
	});

	it('refuses an operator and a viewer with 403 and deletes nothing', async () => {
		const org = await catalogOrganization();
		const id = await org.seedTemplate();

		for (const level of ['operate', 'view'] as const) {
			await expect((await org.catalog(level)).deleteTemplate(id)).rejects.toMatchObject({
				status: 403,
				message: NO_CONFIGURE
			});
		}
		expect(await org.storedTemplate(id)).not.toBeNull();
	});
});

describe('Onboarding template steps in Postgres', () => {
	it('creates a step in its own Organization, with the stages and Training type it is given', async () => {
		const org = await catalogOrganization();
		const catalog = await org.catalog('configure');
		const templateId = await org.seedTemplate();
		const typeId = await org.seedTrainingType();

		const paperwork = await catalog.createStep({
			templateId,
			name: 'Forms',
			description: 'Bring ID',
			stepType: 'paperwork',
			trainingTypeId: null,
			stages: ['Issued', 'Filed'],
			sortOrder: 4
		});
		const training = await catalog.createStep({
			templateId,
			name: 'Safety',
			description: null,
			stepType: 'training',
			trainingTypeId: typeId,
			stages: null,
			sortOrder: 5
		});

		expect(paperwork).toEqual({
			id: expect.any(String),
			organization_id: org.orgId,
			templateId,
			name: 'Forms',
			description: 'Bring ID',
			stepType: 'paperwork',
			trainingTypeId: null,
			stages: ['Issued', 'Filed'],
			sortOrder: 4,
			created_at: expect.any(String)
		});
		expect(training).toMatchObject({ trainingTypeId: typeId, stages: null, description: null });
	});

	it('keeps the id it is given, and refuses an id that is already taken', async () => {
		const org = await catalogOrganization();
		const catalog = await org.catalog('configure');
		const templateId = await org.seedTemplate();
		const id = randomUUID();
		const data = {
			templateId,
			name: 'Prepared',
			description: null,
			stepType: 'checkbox' as const,
			trainingTypeId: null,
			stages: null,
			sortOrder: 0
		};

		expect((await catalog.createStep({ ...data, id })).id).toBe(id);
		await expect(catalog.createStep({ ...data, id, name: 'Other name' })).rejects.toThrow();
		expect((await org.storedSteps(templateId)).map((step) => step.name)).toEqual(['Prepared']);
	});

	it('refuses a second step with the same name in one template, on create, rename and move, but not in another', async () => {
		const org = await catalogOrganization();
		const catalog = await org.catalog('configure');
		const arrival = await org.seedTemplate();
		const departure = await org.seedTemplate();
		const paperwork = await org.seedStep(arrival, { name: 'Paperwork' });
		const other = await org.seedStep(arrival, { name: 'Other' });
		const moving = await org.seedStep(departure, { name: 'Paperwork' });
		const taken = { status: 409, message: STEP_NAME_EXISTS_MESSAGE };
		const data = {
			templateId: arrival,
			name: 'Paperwork',
			description: null,
			stepType: 'checkbox' as const,
			trainingTypeId: null,
			stages: null,
			sortOrder: 3
		};

		await expect(catalog.createStep(data)).rejects.toMatchObject(taken);
		await expect(catalog.updateStep(other, { name: 'Paperwork' })).rejects.toMatchObject(taken);
		await expect(catalog.updateStep(moving, { templateId: arrival })).rejects.toMatchObject(taken);
		expect((await catalog.updateStep(paperwork, { name: 'Paperwork', description: 'Same name' })).description).toBe(
			'Same name'
		);
		expect((await catalog.createStep({ ...data, templateId: departure, name: 'Fresh' })).name).toBe('Fresh');
		expect((await catalog.findStepByTemplateAndName(arrival, 'Paperwork'))?.id).toBe(paperwork);
		expect((await org.storedSteps(arrival)).map((step) => step.name).sort()).toEqual(['Other', 'Paperwork']);
	});

	it('patches only the fields it is given, clears with null, and refuses a missing or foreign step', async () => {
		const org = await catalogOrganization();
		const other = await catalogOrganization();
		const catalog = await org.catalog('configure');
		const templateId = await org.seedTemplate();
		const typeId = await org.seedTrainingType();
		const id = await org.seedStep(templateId, {
			name: 'Forms',
			description: 'Keep',
			step_type: 'paperwork',
			stages: ['Issued', 'Filed'],
			training_type_id: typeId,
			sort_order: 3
		});
		const foreign = await other.seedStep(await other.seedTemplate(), { name: 'Foreign' });

		expect(await catalog.updateStep(id, { name: 'Renamed' })).toMatchObject({
			id,
			name: 'Renamed',
			description: 'Keep',
			stages: ['Issued', 'Filed'],
			trainingTypeId: typeId,
			sortOrder: 3
		});
		expect(await catalog.updateStep(id, { description: null, stages: null, trainingTypeId: null })).toMatchObject({
			name: 'Renamed',
			description: null,
			stages: null,
			trainingTypeId: null,
			sortOrder: 3
		});
		await expect(catalog.updateStep(randomUUID(), { name: 'Nobody' })).rejects.toThrow();
		await expect(catalog.updateStep(foreign, { name: 'Taken over' })).rejects.toThrow();
		expect((await other.storedStep(foreign))?.name).toBe('Foreign');
	});

	it('refuses a template or Training type from another Organization, on create and on update', async () => {
		const org = await catalogOrganization();
		const other = await catalogOrganization();
		const catalog = await org.catalog('configure');
		const templateId = await org.seedTemplate();
		const stepId = await org.seedStep(templateId, { name: 'Mine' });
		const foreignTemplate = await other.seedTemplate();
		const foreignType = await other.seedTrainingType();
		const data = {
			templateId,
			name: 'New',
			description: null,
			stepType: 'training' as const,
			trainingTypeId: null,
			stages: null,
			sortOrder: 0
		};

		await expect(catalog.createStep({ ...data, templateId: foreignTemplate })).rejects.toThrow(/row-level security/);
		await expect(catalog.createStep({ ...data, trainingTypeId: foreignType })).rejects.toThrow(/row-level security/);
		await expect(catalog.updateStep(stepId, { trainingTypeId: foreignType })).rejects.toThrow(/row-level security/);
		await expect(catalog.updateStep(stepId, { templateId: foreignTemplate })).rejects.toThrow(/row-level security/);
		expect(await org.storedSteps(templateId)).toEqual([{ id: stepId, name: 'Mine', sort_order: 0 }]);
	});

	it('lists every step past one page by position then id, for one template or all, and none from another Organization', async () => {
		const org = await catalogOrganization();
		const other = await catalogOrganization();
		const catalog = await org.catalog('view');
		const crowded = await org.seedTemplate();
		const small = await org.seedTemplate();
		const tied = await org.seedSteps(
			crowded,
			Array.from({ length: 1001 }, (_, index) => checkbox(`Tied ${index}`))
		);
		const [later] = await org.seedSteps(small, [checkbox('Later', 5)]);
		await other.seedStep(await other.seedTemplate(), { sort_order: -1 });

		expect((await catalog.listSteps(crowded)).map((step) => step.id)).toEqual([...tied].sort());
		expect((await catalog.listSteps(small)).map((step) => step.id)).toEqual([later]);
		expect((await catalog.listSteps()).map((step) => step.id)).toEqual([...tied].sort().concat(later));
		expect(await catalog.listSteps(randomUUID())).toEqual([]);
	});

	it('deletes one step, tells its started packets nothing more, and answers a missing or foreign step quietly', async () => {
		const org = await catalogOrganization();
		const other = await catalogOrganization();
		const catalog = await org.catalog('configure');
		const templateId = await org.seedTemplate();
		const keep = await org.seedStep(templateId, { name: 'Keep' });
		const drop = await org.seedStep(templateId, { name: 'Drop' });
		const { progressId } = await org.seedPacket(templateId, drop);
		const foreign = await other.seedStep(await other.seedTemplate());

		await catalog.deleteStep(drop);
		await catalog.deleteStep(drop);
		await catalog.deleteStep(randomUUID());
		await catalog.deleteStep(foreign);

		expect((await org.storedSteps(templateId)).map((step) => step.id)).toEqual([keep]);
		expect(await other.storedStep(foreign)).not.toBeNull();
		const progress = await must(
			db.service.from('onboarding_step_progress').select('id, template_step_id').eq('id', progressId).single()
		);
		expect(progress.template_step_id).toBeNull();
	});
});

describe('Reordering Onboarding template steps in Postgres', () => {
	async function orderedTemplate(count = 3) {
		const org = await catalogOrganization();
		const templateId = await org.seedTemplate();
		const ids = await org.seedSteps(
			templateId,
			Array.from({ length: count }, (_, index) => checkbox(`Step ${index}`, (index + 1) * 10))
		);
		return { org, templateId, ids };
	}

	it('numbers the steps from zero in the chosen order and answers them in that order', async () => {
		const { org, templateId, ids } = await orderedTemplate();
		const catalog = await org.catalog('configure');
		const [first, second, third] = ids;

		const saved = await catalog.reorderSteps(templateId, [third, first, second]);

		expect(saved.map((step) => [step.id, step.sortOrder])).toEqual([
			[third, 0],
			[first, 1],
			[second, 2]
		]);
		expect((await org.storedSteps(templateId)).map((step) => step.id)).toEqual([third, first, second]);
		expect(await catalog.reorderSteps(templateId, [third, first, second])).toEqual(saved);
	});

	it('answers an empty list for a template with no steps', async () => {
		const org = await catalogOrganization();
		const catalog = await org.catalog('configure');

		expect(await catalog.reorderSteps(await org.seedTemplate(), [])).toEqual([]);
	});

	it('refuses an order that is not every step of the template once with 409 and changes nothing', async () => {
		const { org, templateId, ids } = await orderedTemplate();
		const other = await catalogOrganization();
		const catalog = await org.catalog('configure');
		const [first, second, third] = ids;
		const foreign = await other.seedStep(await other.seedTemplate());
		const elsewhere = await org.seedStep(await org.seedTemplate());

		for (const order of [
			[first, second],
			[first, second, third, elsewhere],
			[first, first, second],
			[first, second, foreign],
			[]
		]) {
			await expect(catalog.reorderSteps(templateId, order)).rejects.toMatchObject({
				status: 409,
				message: ORDER_MISMATCH
			});
		}
		expect((await org.storedSteps(templateId)).map((step) => step.sort_order)).toEqual([10, 20, 30]);
	});

	it('answers 404 for a missing or foreign template and 400 for a malformed step id', async () => {
		const { org, templateId, ids } = await orderedTemplate(1);
		const other = await catalogOrganization();
		const catalog = await org.catalog('configure');

		await expect(catalog.reorderSteps(randomUUID(), ids)).rejects.toMatchObject({ status: 404, message: NOT_FOUND });
		await expect(catalog.reorderSteps(await other.seedTemplate(), [])).rejects.toMatchObject({ status: 404 });
		await expect(catalog.reorderSteps(templateId, ['not-a-uuid'])).rejects.toMatchObject({ status: 400 });
	});

	it('refuses an operator and a viewer with 403 and changes nothing', async () => {
		const { org, templateId, ids } = await orderedTemplate(2);

		for (const level of ['operate', 'view'] as const) {
			await expect((await org.catalog(level)).reorderSteps(templateId, [...ids].reverse())).rejects.toMatchObject({
				status: 403,
				message: NO_CONFIGURE
			});
		}
		expect((await org.storedSteps(templateId)).map((step) => step.id)).toEqual(ids);
	});
});

describe('Onboarding catalog access in Postgres', () => {
	it('lets a viewer read templates and steps, and shows nothing to a member without Onboarding', async () => {
		const org = await catalogOrganization();
		const templateId = await org.seedTemplate({ name: 'Arrival' });
		const stepId = await org.seedStep(templateId);
		const viewer = await org.catalog('view');
		const outsider = await org.catalog('none');

		expect((await viewer.listTemplates()).map((template) => template.id)).toEqual([templateId]);
		expect((await viewer.listSteps()).map((step) => step.id)).toEqual([stepId]);
		expect(await viewer.hasAnyTemplate()).toBe(true);
		expect(await outsider.listTemplates()).toEqual([]);
		expect(await outsider.listSteps()).toEqual([]);
		expect(await outsider.findTemplate(templateId)).toBeNull();
		expect(await outsider.hasAnyTemplate()).toBe(false);
	});

	it('refuses an operator, a viewer and a Group-scoped configurer every write and changes nothing', async () => {
		const org = await catalogOrganization();
		const templateId = await org.seedTemplate({ name: 'Arrival', description: 'Keep' });
		const stepId = await org.seedStep(templateId, { name: 'Keep' });
		const { id: groupId } = await must(
			db.service.from('groups').insert({ organization_id: org.orgId, name: 'Alpha' }).select('id').single()
		);
		const scoped = createSupabaseOnboardingCatalogPersistence(
			await db.signInMember(org.orgId, { lane: 'onboarding', level: 'configure', groupIds: [groupId] }),
			org.orgId
		);
		const step = {
			templateId,
			name: 'New',
			description: null,
			stepType: 'checkbox' as const,
			trainingTypeId: null,
			stages: null,
			sortOrder: 1
		};

		expect(await scoped.findTemplate(templateId)).not.toBeNull();
		for (const catalog of [await org.catalog('operate'), await org.catalog('view'), scoped]) {
			await expect(catalog.createTemplate({ name: 'New', description: null })).rejects.toThrow(/row-level security/);
			await expect(catalog.createStep(step)).rejects.toThrow(/row-level security/);
			await expect(catalog.updateTemplate(templateId, { name: 'Changed' })).rejects.toThrow();
			await expect(catalog.updateStep(stepId, { name: 'Changed' })).rejects.toThrow();
			await catalog.deleteStep(stepId);
		}

		expect(await org.storedTemplate(templateId)).toMatchObject({ name: 'Arrival', description: 'Keep' });
		expect((await org.storedStep(stepId))?.name).toBe('Keep');
		expect(await org.templateIds()).toEqual([templateId]);
	});

	it('keeps a configurer of two Organizations to the one the adapter was opened for', async () => {
		const first = await catalogOrganization();
		const second = await catalogOrganization();
		const client = await db.signInMember([first.orgId, second.orgId], { lane: 'onboarding', level: 'configure' });
		const inFirst = createSupabaseOnboardingCatalogPersistence(client, first.orgId);
		const secondTemplate = await second.seedTemplate({ name: 'Second' });
		const secondStep = await second.seedStep(secondTemplate, { name: 'Second step' });
		const firstTemplate = await first.seedTemplate({ name: 'First' });

		expect((await inFirst.listTemplates()).map((template) => template.id)).toEqual([firstTemplate]);
		expect(await inFirst.listSteps()).toEqual([]);
		expect(await inFirst.findTemplate(secondTemplate)).toBeNull();
		expect(await inFirst.findTemplateByName('Second')).toBeNull();
		expect(await inFirst.findStep(secondStep)).toBeNull();
		await expect(inFirst.updateTemplate(secondTemplate, { name: 'Taken over' })).rejects.toThrow();
		await expect(inFirst.updateStep(secondStep, { name: 'Taken over' })).rejects.toThrow();
		await inFirst.deleteStep(secondStep);
		expect(await inFirst.deleteTemplate(secondTemplate)).toBe(false);
		await expect(inFirst.reorderSteps(secondTemplate, [secondStep])).rejects.toMatchObject({ status: 404 });
		expect((await second.storedTemplate(secondTemplate))?.name).toBe('Second');
		expect((await second.storedStep(secondStep))?.name).toBe('Second step');
	});
});
