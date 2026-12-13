import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { CapabilityLevel } from '$lib/access/memberAccessShape';
import { disposableSupabase, must, type DisposableSupabase } from '$lib/access/test-support/disposableSupabase.server';
import type { SupabaseClient } from '$lib/server/database';
import type { TablesInsert } from '$lib/server/database.types';
import { ALREADY_ONBOARDING } from '../contracts';
import { createSupabaseOnboardingInactiveStepRemovalPort } from './onboardingInactiveStepRemovalProvider.server';
import { createSupabaseOnboardingLifecycleTransitionPort } from './onboardingLifecycleProvider.server';
import { createSupabaseOnboardingNoteAppendPort } from './onboardingNoteAppendProvider.server';
import { createSupabaseOnboardingPacketCreationPort } from './onboardingPacketCreationProvider.server';
import { createSupabaseOnboardingReconciliationPort } from './onboardingReconciliationProvider.server';

type PacketRow = Partial<Omit<TablesInsert<'personnel_onboardings'>, 'organization_id' | 'personnel_id'>>;
type ProgressRow = Partial<Omit<TablesInsert<'onboarding_step_progress'>, 'organization_id' | 'onboarding_id'>> & {
	step_name: string;
};
type TemplateStepRow = Omit<TablesInsert<'onboarding_template_steps'>, 'organization_id' | 'template_id'>;

let db: DisposableSupabase;

beforeAll(() => {
	db = disposableSupabase();
});

const today = () => new Date().toISOString().slice(0, 10);

async function workflowOrganization() {
	const orgId = await db.createOrganization();
	const members = new Map<string, Promise<SupabaseClient>>();

	function memberAt(level: CapabilityLevel, groupIds?: string[]) {
		const key = `${level}:${groupIds?.join(',') ?? ''}`;
		if (!members.has(key)) members.set(key, db.signInMember(orgId, { lane: 'onboarding', level, groupIds }));
		return members.get(key)!;
	}

	async function addGroup() {
		const { id } = await must(
			db.service
				.from('groups')
				.insert({ organization_id: orgId, name: `Group ${randomUUID()}` })
				.select('id')
				.single()
		);
		return id;
	}

	async function addPerson(groupId: string | null = null) {
		const { id } = await must(
			db.service
				.from('personnel')
				.insert({
					organization_id: orgId,
					rank: 'SGT',
					first_name: 'Contract',
					last_name: 'Person',
					slug: `contract-${randomUUID()}`,
					group_id: groupId
				})
				.select('id')
				.single()
		);
		return id;
	}

	async function seedTemplate(steps: TemplateStepRow[] = []) {
		const { id: templateId } = await must(
			db.service
				.from('onboarding_templates')
				.insert({ organization_id: orgId, name: `Template ${randomUUID()}` })
				.select('id')
				.single()
		);
		const saved = steps.length
			? await must(
					db.service
						.from('onboarding_template_steps')
						.insert(steps.map((step) => ({ ...step, organization_id: orgId, template_id: templateId })))
						.select('id,name')
				)
			: [];
		const stepIds = Object.fromEntries(saved.map((step) => [step.name, step.id]));
		return { templateId, stepIds };
	}

	async function seedTrainingType() {
		const { id } = await must(
			db.service
				.from('training_types')
				.insert({ organization_id: orgId, name: `Type ${randomUUID()}` })
				.select('id')
				.single()
		);
		return id;
	}

	async function seedPacket(personnelId: string, row: PacketRow = {}) {
		const { id } = await must(
			db.service
				.from('personnel_onboardings')
				.insert({ ...row, organization_id: orgId, personnel_id: personnelId })
				.select('id')
				.single()
		);
		return id;
	}

	async function seedProgress(onboardingId: string, rows: ProgressRow[]) {
		const saved = await must(
			db.service
				.from('onboarding_step_progress')
				.insert(
					rows.map((row, index) => ({
						step_type: 'checkbox',
						notes: [],
						active: true,
						completed: false,
						sort_order: index,
						...row,
						organization_id: orgId,
						onboarding_id: onboardingId
					}))
				)
				.select('id')
		);
		return saved.map(({ id }) => id);
	}

	return {
		orgId,
		addGroup,
		addPerson,
		seedTemplate,
		seedTrainingType,
		seedPacket,
		seedProgress,
		memberAt,
		async seedOpenPacket(personnelId?: string, steps: ProgressRow[] = [{ step_name: 'Tick' }]) {
			const person = personnelId ?? (await this.addPerson());
			const packetId = await seedPacket(person, { status: 'in_progress' });
			return { personnelId: person, packetId, stepIds: await seedProgress(packetId, steps) };
		},
		async storedPacket(id: string) {
			return must(db.service.from('personnel_onboardings').select('*').eq('id', id).single());
		},
		async storedProgress(id: string) {
			return must(db.service.from('onboarding_step_progress').select('*').eq('id', id).maybeSingle());
		},
		async stepsOf(onboardingId: string) {
			return must(
				db.service
					.from('onboarding_step_progress')
					.select('*')
					.eq('onboarding_id', onboardingId)
					.order('sort_order')
					.order('id')
			);
		}
	};
}

type Organization = Awaited<ReturnType<typeof workflowOrganization>>;

const checkbox = (name: string, sort_order: number): TemplateStepRow => ({ name, step_type: 'checkbox', sort_order });
const paperwork = (name: string, sort_order: number, stages: string[]): TemplateStepRow => ({
	name,
	step_type: 'paperwork',
	sort_order,
	stages
});

async function startPort(org: Organization, level: CapabilityLevel = 'operate', groupIds?: string[]) {
	return createSupabaseOnboardingPacketCreationPort(await org.memberAt(level, groupIds));
}

describe('Starting an Onboarding packet in Postgres', () => {
	it('copies the template steps in order whatever steps the caller sends, with Paperwork at its first stage', async () => {
		const org = await workflowOrganization();
		const start = await startPort(org);
		const { templateId, stepIds } = await org.seedTemplate([
			paperwork('Forms', 20, ['Issued', 'Filed']),
			checkbox('Sign', 10)
		]);
		const personnelId = await org.addPerson();

		const result = await start.create(org.orgId, {
			personnelId,
			templateId,
			startedAt: '2026-03-01',
			steps: [
				{
					template_step_id: randomUUID(),
					step_name: 'Invented by the caller',
					step_type: 'checkbox',
					training_type_id: null,
					stages: null,
					sort_order: 0,
					completed: true
				}
			]
		});

		expect(result.onboarding).toMatchObject({
			personnel_id: personnelId,
			template_id: templateId,
			status: 'in_progress',
			started_at: '2026-03-01',
			completed_at: null,
			cancelled_at: null
		});
		expect(result.steps.map((step) => step.step_name)).toEqual(['Sign', 'Forms']);
		expect(result.steps).toEqual([
			expect.objectContaining({
				template_step_id: stepIds.Sign,
				step_type: 'checkbox',
				sort_order: 10,
				completed: false,
				current_stage: null,
				active: true,
				notes: []
			}),
			expect.objectContaining({
				template_step_id: stepIds.Forms,
				step_type: 'paperwork',
				stages: ['Issued', 'Filed'],
				sort_order: 20,
				completed: false,
				current_stage: 'Issued'
			})
		]);
		expect((await org.stepsOf(result.onboarding.id)).map((step) => step.id)).toEqual(result.steps.map((s) => s.id));
	});

	it('gives template steps that share a sort order distinct places in the packet', async () => {
		const org = await workflowOrganization();
		const { templateId } = await org.seedTemplate([checkbox('First', 0), checkbox('Second', 0), checkbox('Third', 0)]);

		const result = await (
			await startPort(org)
		).create(org.orgId, {
			personnelId: await org.addPerson(),
			templateId,
			startedAt: today(),
			steps: []
		});

		expect(result.steps.map((step) => step.sort_order)).toEqual([0, 1, 2]);
	});

	it('completes a Training step for a Person who already holds that Training record', async () => {
		const org = await workflowOrganization();
		const trainingTypeId = await org.seedTrainingType();
		const { templateId } = await org.seedTemplate([
			{ name: 'CPR', step_type: 'training', sort_order: 0, training_type_id: trainingTypeId }
		]);
		const trained = await org.addPerson();
		await must(
			db.service
				.from('personnel_trainings')
				.insert({ organization_id: org.orgId, personnel_id: trained, training_type_id: trainingTypeId })
		);
		const start = await startPort(org);
		const input = { templateId, startedAt: today(), steps: [] };

		const withRecord = await start.create(org.orgId, { ...input, personnelId: trained });
		const without = await start.create(org.orgId, { ...input, personnelId: await org.addPerson() });

		expect(withRecord.steps.map((step) => step.completed)).toEqual([true]);
		expect(without.steps.map((step) => step.completed)).toEqual([false]);
	});

	it('allows one active packet per Person: a second start is a 409 until the first is closed', async () => {
		const org = await workflowOrganization();
		const start = await startPort(org);
		const { templateId } = await org.seedTemplate([checkbox('Sign', 0)]);
		const personnelId = await org.addPerson();
		const input = { personnelId, templateId, startedAt: today(), steps: [] };

		const first = await start.create(org.orgId, input);
		await expect(start.create(org.orgId, input)).rejects.toMatchObject({
			status: 409,
			reason: ALREADY_ONBOARDING
		});
		await expect(start.create(org.orgId, { ...input, personnelId: await org.addPerson() })).resolves.toBeDefined();

		await must(
			db.service
				.from('personnel_onboardings')
				.update({ status: 'cancelled', cancelled_at: new Date().toISOString() })
				.eq('id', first.onboarding.id)
		);
		await expect(start.create(org.orgId, input)).resolves.toMatchObject({ onboarding: { status: 'in_progress' } });
	});

	it('refuses an unknown or foreign template with 404, an archived Person with 409, and a missing start date', async () => {
		const org = await workflowOrganization();
		const other = await workflowOrganization();
		const start = await startPort(org);
		const { templateId } = await org.seedTemplate();
		const foreign = await other.seedTemplate();
		const personnelId = await org.addPerson();
		const archived = await org.addPerson();
		await must(db.service.from('personnel').update({ archived_at: new Date().toISOString() }).eq('id', archived));
		const input = { personnelId, templateId, startedAt: today(), steps: [] };

		await expect(start.create(org.orgId, { ...input, templateId: randomUUID() })).rejects.toMatchObject({
			status: 404
		});
		await expect(start.create(org.orgId, { ...input, templateId: foreign.templateId })).rejects.toMatchObject({
			status: 404
		});
		await expect(start.create(org.orgId, { ...input, personnelId: archived })).rejects.toMatchObject({
			status: 409,
			message: 'This person is archived. Restore them before onboarding them.'
		});
		const missingDate = await start
			.create(org.orgId, { ...input, startedAt: null as unknown as string })
			.catch((error: unknown) => error);
		expect(missingDate).toMatchObject({ message: 'Onboarding start date is required' });
		expect(missingDate).not.toHaveProperty('status');
		expect(await must(db.service.from('personnel_onboardings').select('id').eq('organization_id', org.orgId))).toEqual(
			[]
		);
	});

	it('starts a packet only for a member who may operate Onboarding and reaches the Person', async () => {
		const org = await workflowOrganization();
		const other = await workflowOrganization();
		const groupId = await org.addGroup();
		const otherGroupId = await org.addGroup();
		const { templateId } = await org.seedTemplate();
		const inGroup = await org.addPerson(groupId);
		const outside = await org.addPerson(otherGroupId);
		const ungrouped = await org.addPerson();
		const input = { templateId, startedAt: today(), steps: [] };

		await expect(
			(await startPort(org, 'view')).create(org.orgId, { ...input, personnelId: inGroup })
		).rejects.toMatchObject({ status: 403 });
		const scoped = await startPort(org, 'operate', [groupId]);
		await expect(scoped.create(org.orgId, { ...input, personnelId: outside })).rejects.toMatchObject({ status: 403 });
		await expect(scoped.create(org.orgId, { ...input, personnelId: ungrouped })).rejects.toMatchObject({
			status: 403
		});
		await expect(
			(await startPort(org)).create(org.orgId, { ...input, personnelId: await other.addPerson() })
		).rejects.toMatchObject({ status: 403 });
		await expect(scoped.create(org.orgId, { ...input, personnelId: inGroup })).resolves.toMatchObject({
			onboarding: { personnel_id: inGroup }
		});
	});
});

async function lifecyclePort(org: Organization, level: CapabilityLevel = 'operate', groupIds?: string[]) {
	return createSupabaseOnboardingLifecycleTransitionPort(await org.memberAt(level, groupIds));
}

describe('Closing and reopening an Onboarding packet in Postgres', () => {
	it('completes an in-progress packet on the current day and counts the active steps still open', async () => {
		const org = await workflowOrganization();
		const lifecycle = await lifecyclePort(org);
		const { packetId } = await org.seedOpenPacket(undefined, [
			{ step_name: 'Done', completed: true },
			{ step_name: 'Open' },
			{ step_name: 'Retired', active: false }
		]);

		const result = await lifecycle.transition(org.orgId, packetId, { kind: 'complete', at: today() });

		expect(result).toEqual({
			id: packetId,
			status: 'completed',
			completed_at: today(),
			cancelled_at: null,
			incomplete: [{ count: 1 }]
		});
		expect(await org.storedPacket(packetId)).toMatchObject({ status: 'completed', completed_at: today() });
	});

	it('counts no open steps when every active step is done', async () => {
		const org = await workflowOrganization();
		const { packetId } = await org.seedOpenPacket(undefined, [{ step_name: 'Done', completed: true }]);

		const result = await (await lifecyclePort(org)).transition(org.orgId, packetId, { kind: 'complete', at: today() });

		expect(result?.incomplete).toEqual([{ count: 0 }]);
	});

	it('refuses a completion date more than a day from the current day with 400', async () => {
		const org = await workflowOrganization();
		const lifecycle = await lifecyclePort(org);
		const { packetId } = await org.seedOpenPacket();
		const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

		await expect(
			lifecycle.transition(org.orgId, packetId, { kind: 'complete', at: '2020-01-01' })
		).rejects.toMatchObject({
			status: 400
		});
		expect(await org.storedPacket(packetId)).toMatchObject({ status: 'in_progress', completed_at: null });
		await expect(lifecycle.transition(org.orgId, packetId, { kind: 'complete', at: yesterday })).resolves.toMatchObject(
			{ status: 'completed', completed_at: yesterday }
		);
	});

	it('cancels an in-progress packet at the database clock, whatever instant is sent', async () => {
		const org = await workflowOrganization();
		const { packetId } = await org.seedOpenPacket();

		const result = await (
			await lifecyclePort(org)
		).transition(org.orgId, packetId, {
			kind: 'cancel',
			at: '2020-01-01T00:00:00.000Z'
		});

		expect(result).toMatchObject({ id: packetId, status: 'cancelled', completed_at: null });
		expect(Math.abs(Date.now() - Date.parse(result!.cancelled_at!))).toBeLessThan(60_000);
	});

	it('reopens a cancelled packet, clearing its closing dates', async () => {
		const org = await workflowOrganization();
		const personnelId = await org.addPerson();
		const packetId = await org.seedPacket(personnelId, { status: 'cancelled', cancelled_at: new Date().toISOString() });

		const result = await (await lifecyclePort(org)).transition(org.orgId, packetId, { kind: 'reopen' });

		expect(result).toEqual({ id: packetId, status: 'in_progress', cancelled_at: null, completed_at: null });
	});

	it('answers a transition the packet is not in the right status for, or cannot be found, with null and changes nothing', async () => {
		const org = await workflowOrganization();
		const other = await workflowOrganization();
		const lifecycle = await lifecyclePort(org);
		const completed = await org.seedPacket(await org.addPerson(), { status: 'completed', completed_at: today() });
		const cancelled = await org.seedPacket(await org.addPerson(), {
			status: 'cancelled',
			cancelled_at: new Date().toISOString()
		});
		const { packetId: open } = await org.seedOpenPacket();
		const { packetId: foreign } = await other.seedOpenPacket();

		expect(await lifecycle.transition(org.orgId, completed, { kind: 'reopen' })).toBeNull();
		expect(await lifecycle.transition(org.orgId, completed, { kind: 'cancel', at: today() })).toBeNull();
		expect(await lifecycle.transition(org.orgId, cancelled, { kind: 'complete', at: today() })).toBeNull();
		expect(await lifecycle.transition(org.orgId, open, { kind: 'reopen' })).toBeNull();
		expect(await lifecycle.transition(org.orgId, randomUUID(), { kind: 'cancel', at: today() })).toBeNull();
		expect(await lifecycle.transition(org.orgId, foreign, { kind: 'cancel', at: today() })).toBeNull();
		expect(await org.storedPacket(completed)).toMatchObject({ status: 'completed' });
		expect(await org.storedPacket(cancelled)).toMatchObject({ status: 'cancelled' });
		expect(await other.storedPacket(foreign)).toMatchObject({ status: 'in_progress' });
	});

	it('refuses to reopen a packet while its Person has another active one, or is archived, with 409', async () => {
		const org = await workflowOrganization();
		const lifecycle = await lifecyclePort(org);
		const busy = await org.addPerson();
		const reopenable = await org.seedPacket(busy, { status: 'cancelled', cancelled_at: new Date().toISOString() });
		await org.seedPacket(busy, { status: 'in_progress' });
		const archived = await org.addPerson();
		const archivedPacket = await org.seedPacket(archived, {
			status: 'cancelled',
			cancelled_at: new Date().toISOString()
		});
		await must(db.service.from('personnel').update({ archived_at: new Date().toISOString() }).eq('id', archived));

		await expect(lifecycle.transition(org.orgId, reopenable, { kind: 'reopen' })).rejects.toMatchObject({
			status: 409,
			message: 'This person already has an active onboarding'
		});
		await expect(lifecycle.transition(org.orgId, archivedPacket, { kind: 'reopen' })).rejects.toMatchObject({
			status: 409,
			message: 'This person is archived. Restore them before onboarding them.'
		});
		expect(await org.storedPacket(reopenable)).toMatchObject({ status: 'cancelled' });
		expect(await org.storedPacket(archivedPacket)).toMatchObject({ status: 'cancelled' });
	});

	it('changes a packet only for a member who may operate Onboarding and reaches its Person', async () => {
		const org = await workflowOrganization();
		const groupId = await org.addGroup();
		const inGroup = await org.seedOpenPacket(await org.addPerson(groupId));
		const outside = await org.seedOpenPacket(await org.addPerson(await org.addGroup()));
		const command = { kind: 'cancel', at: today() } as const;

		expect(await (await lifecyclePort(org, 'view')).transition(org.orgId, inGroup.packetId, command)).toBeNull();
		const scoped = await lifecyclePort(org, 'operate', [groupId]);
		expect(await scoped.transition(org.orgId, outside.packetId, command)).toBeNull();
		expect(await org.storedPacket(inGroup.packetId)).toMatchObject({ status: 'in_progress' });
		expect(await org.storedPacket(outside.packetId)).toMatchObject({ status: 'in_progress' });
		expect(await scoped.transition(org.orgId, inGroup.packetId, command)).toMatchObject({ status: 'cancelled' });
	});
});

async function notePort(org: Organization, level: CapabilityLevel = 'operate', groupIds?: string[]) {
	return createSupabaseOnboardingNoteAppendPort(await org.memberAt(level, groupIds));
}

describe('Appending an Onboarding step note in Postgres', () => {
	it('appends the note after the saved ones, stamped with the database clock and the author', async () => {
		const org = await workflowOrganization();
		const member = await org.memberAt('operate');
		const { data } = await member.auth.getUser();
		const earlier = { text: 'Called', timestamp: '2026-03-02T00:00:00.000Z', userId: 'someone-else' };
		const { stepIds } = await org.seedOpenPacket(undefined, [{ step_name: 'Tick', notes: [earlier] }]);

		const saved = await (await notePort(org)).append(org.orgId, stepIds[0], 'Left a voicemail');

		expect(saved).toEqual({
			id: stepIds[0],
			notes: [
				earlier,
				{
					text: 'Left a voicemail',
					timestamp: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:]{8}\.\d{3}Z$/),
					userId: data.user!.id
				}
			]
		});
		expect(Math.abs(Date.now() - Date.parse(saved.notes[1].timestamp))).toBeLessThan(60_000);
		expect((await org.storedProgress(stepIds[0]))?.notes).toEqual(saved.notes);
	});

	it('answers an unknown or foreign step with 404, and saved notes that are not a list as a server fault', async () => {
		const org = await workflowOrganization();
		const other = await workflowOrganization();
		const append = await notePort(org);
		const foreign = await other.seedOpenPacket();
		const broken = await org.seedOpenPacket(undefined, [{ step_name: 'Broken', notes: { legacy: true } }]);

		await expect(append.append(org.orgId, randomUUID(), 'Hello')).rejects.toMatchObject({ status: 404 });
		await expect(append.append(org.orgId, foreign.stepIds[0], 'Hello')).rejects.toMatchObject({ status: 404 });
		const failure = await append.append(org.orgId, broken.stepIds[0], 'Hello').catch((error: unknown) => error);
		expect(failure).toMatchObject({ message: 'Saved onboarding notes must be an array' });
		expect(failure).not.toHaveProperty('status');
		expect((await org.storedProgress(foreign.stepIds[0]))?.notes).toEqual([]);
	});

	it('appends only for a member who may operate Onboarding and reaches the packet Person', async () => {
		const org = await workflowOrganization();
		const groupId = await org.addGroup();
		const inGroup = await org.seedOpenPacket(await org.addPerson(groupId));
		const outside = await org.seedOpenPacket(await org.addPerson(await org.addGroup()));

		await expect((await notePort(org, 'view')).append(org.orgId, inGroup.stepIds[0], 'Hi')).rejects.toMatchObject({
			status: 403
		});
		const scoped = await notePort(org, 'operate', [groupId]);
		await expect(scoped.append(org.orgId, outside.stepIds[0], 'Hi')).rejects.toMatchObject({ status: 404 });
		await expect(scoped.append(org.orgId, inGroup.stepIds[0], 'Hi')).resolves.toMatchObject({ id: inGroup.stepIds[0] });
		expect((await org.storedProgress(outside.stepIds[0]))?.notes).toEqual([]);
	});
});

async function removalPort(org: Organization, level: CapabilityLevel = 'operate', groupIds?: string[]) {
	return createSupabaseOnboardingInactiveStepRemovalPort(await org.memberAt(level, groupIds));
}

describe('Removing an inactive Onboarding step in Postgres', () => {
	it('deletes an inactive step and leaves an active one, an unknown one and a foreign one', async () => {
		const org = await workflowOrganization();
		const other = await workflowOrganization();
		const remove = await removalPort(org);
		const { stepIds } = await org.seedOpenPacket(undefined, [
			{ step_name: 'Retired', active: false },
			{ step_name: 'Live' }
		]);
		const foreign = await other.seedOpenPacket(undefined, [{ step_name: 'Retired', active: false }]);

		expect(await remove.remove(org.orgId, stepIds[0])).toEqual({ id: stepIds[0] });
		expect(await remove.remove(org.orgId, stepIds[0])).toBeNull();
		expect(await remove.remove(org.orgId, stepIds[1])).toBeNull();
		expect(await remove.remove(org.orgId, randomUUID())).toBeNull();
		expect(await remove.remove(org.orgId, foreign.stepIds[0])).toBeNull();
		expect(await org.storedProgress(stepIds[0])).toBeNull();
		expect(await org.storedProgress(stepIds[1])).not.toBeNull();
		expect(await other.storedProgress(foreign.stepIds[0])).not.toBeNull();
	});

	it('deletes only for a member who may operate Onboarding and reaches the packet Person', async () => {
		const org = await workflowOrganization();
		const groupId = await org.addGroup();
		const retired = [{ step_name: 'Retired', active: false }];
		const inGroup = await org.seedOpenPacket(await org.addPerson(groupId), retired);
		const outside = await org.seedOpenPacket(await org.addPerson(await org.addGroup()), retired);

		expect(await (await removalPort(org, 'view')).remove(org.orgId, inGroup.stepIds[0])).toBeNull();
		const scoped = await removalPort(org, 'operate', [groupId]);
		expect(await scoped.remove(org.orgId, outside.stepIds[0])).toBeNull();
		expect(await org.storedProgress(inGroup.stepIds[0])).not.toBeNull();
		expect(await org.storedProgress(outside.stepIds[0])).not.toBeNull();
		expect(await scoped.remove(org.orgId, inGroup.stepIds[0])).toEqual({ id: inGroup.stepIds[0] });
	});
});

async function reconcilePort(org: Organization, level: CapabilityLevel = 'configure', groupIds?: string[]) {
	return createSupabaseOnboardingReconciliationPort(await org.memberAt(level, groupIds));
}

describe('Reconciling an Onboarding packet with its template in Postgres', () => {
	it('brings the packet up to its template: matched steps keep their progress, new ones are added, vanished ones go inactive', async () => {
		const org = await workflowOrganization();
		const { templateId, stepIds } = await org.seedTemplate([
			checkbox('Sign', 0),
			paperwork('Forms', 1, ['Issued', 'Filed'])
		]);
		const personnelId = await org.addPerson();
		const packetId = await org.seedPacket(personnelId, { template_id: templateId });
		const note = { text: 'Kept', timestamp: '2026-03-02T00:00:00.000Z', userId: 'u' };
		const [matched, vanished] = await org.seedProgress(packetId, [
			{ step_name: 'Old name', completed: true, notes: [note], template_step_id: stepIds.Sign },
			{ step_name: 'Removed from template' }
		]);

		const result = await (await reconcilePort(org)).reconcile(org.orgId, packetId, null);

		expect(result).toMatchObject({ onboarding_id: packetId, template_id: templateId, old_template_id: templateId });
		const byName = Object.fromEntries(result.steps.map((step) => [step.step_name, step]));
		expect(result.steps).toHaveLength(3);
		expect(byName.Sign).toMatchObject({
			id: matched,
			template_step_id: stepIds.Sign,
			completed: true,
			notes: [note],
			active: true
		});
		expect(byName['Removed from template']).toMatchObject({ id: vanished, active: false, template_step_id: null });
		expect(byName.Forms).toMatchObject({
			template_step_id: stepIds.Forms,
			completed: false,
			current_stage: 'Issued',
			notes: [],
			active: true
		});
		expect(await org.stepsOf(packetId)).toHaveLength(3);
	});

	it('switches the packet to another template, keeping the old template steps as inactive history', async () => {
		const org = await workflowOrganization();
		const from = await org.seedTemplate([checkbox('Sign', 0)]);
		const to = await org.seedTemplate([checkbox('Brief', 0)]);
		const packetId = await org.seedPacket(await org.addPerson(), { template_id: from.templateId });
		const [sign] = await org.seedProgress(packetId, [
			{ step_name: 'Sign', completed: true, template_step_id: from.stepIds.Sign }
		]);

		const result = await (await reconcilePort(org)).reconcile(org.orgId, packetId, to.templateId);

		expect(result).toMatchObject({ template_id: to.templateId, old_template_id: from.templateId });
		expect(await org.storedPacket(packetId)).toMatchObject({ template_id: to.templateId });
		expect(result.steps).toHaveLength(2);
		expect(result.steps.find((step) => step.id === sign)).toMatchObject({ active: false, completed: true });
		expect(result.steps.find((step) => step.id !== sign)).toMatchObject({
			template_step_id: to.stepIds.Brief,
			active: true,
			completed: false
		});
	});

	it('puts Paperwork back to its first stage when the template stopped listing its stage, and keeps it when still listed', async () => {
		const org = await workflowOrganization();
		const { templateId, stepIds } = await org.seedTemplate([
			paperwork('Reworked', 0, ['Reviewed', 'Done']),
			paperwork('Unchanged', 1, ['Issued', 'Filed'])
		]);
		const packetId = await org.seedPacket(await org.addPerson(), { template_id: templateId });
		const [reworked, unchanged] = await org.seedProgress(packetId, [
			{
				step_name: 'Reworked',
				step_type: 'paperwork',
				stages: ['Issued', 'Filed'],
				current_stage: 'Filed',
				completed: true,
				template_step_id: stepIds.Reworked
			},
			{
				step_name: 'Unchanged',
				step_type: 'paperwork',
				stages: ['Issued', 'Filed'],
				current_stage: 'Filed',
				completed: true,
				template_step_id: stepIds.Unchanged
			}
		]);

		await (await reconcilePort(org)).reconcile(org.orgId, packetId, null);

		expect(await org.storedProgress(reworked)).toMatchObject({
			current_stage: 'Reviewed',
			completed: false,
			stages: ['Reviewed', 'Done']
		});
		expect(await org.storedProgress(unchanged)).toMatchObject({ current_stage: 'Filed', completed: true });
	});

	it('matches the steps of a packet whose template was deleted by name and type when it is given a new template', async () => {
		const org = await workflowOrganization();
		const { templateId, stepIds } = await org.seedTemplate([checkbox('Sign', 0)]);
		const packetId = await org.seedPacket(await org.addPerson(), { template_id: null });
		const [orphan] = await org.seedProgress(packetId, [{ step_name: 'Sign', completed: true }]);

		const result = await (await reconcilePort(org)).reconcile(org.orgId, packetId, templateId);

		expect(result).toMatchObject({ template_id: templateId, old_template_id: null });
		expect(result.steps).toEqual([
			expect.objectContaining({ id: orphan, template_step_id: stepIds.Sign, completed: true, active: true })
		]);
	});

	it('refuses a packet with no template to resync with 400, a closed packet with 400, and unknown things with 404', async () => {
		const org = await workflowOrganization();
		const other = await workflowOrganization();
		const reconcile = await reconcilePort(org);
		const { templateId } = await org.seedTemplate();
		const foreignTemplate = await other.seedTemplate();
		const orphaned = await org.seedPacket(await org.addPerson(), { template_id: null });
		const closed = await org.seedPacket(await org.addPerson(), {
			template_id: templateId,
			status: 'completed',
			completed_at: today()
		});
		const open = await org.seedPacket(await org.addPerson(), { template_id: templateId });
		const foreign = await other.seedPacket(await other.addPerson(), { template_id: foreignTemplate.templateId });

		await expect(reconcile.reconcile(org.orgId, orphaned, null)).rejects.toMatchObject({
			status: 400,
			message: 'Cannot resync: template has been deleted'
		});
		await expect(reconcile.reconcile(org.orgId, closed, null)).rejects.toMatchObject({
			status: 400,
			message: 'Only in-progress onboardings can be reconciled'
		});
		await expect(reconcile.reconcile(org.orgId, open, randomUUID())).rejects.toMatchObject({ status: 404 });
		await expect(reconcile.reconcile(org.orgId, open, foreignTemplate.templateId)).rejects.toMatchObject({
			status: 404
		});
		await expect(reconcile.reconcile(org.orgId, randomUUID(), null)).rejects.toMatchObject({ status: 404 });
		await expect(reconcile.reconcile(org.orgId, foreign, null)).rejects.toMatchObject({ status: 404 });
		expect(await org.storedPacket(open)).toMatchObject({ template_id: templateId });
	});

	it('reconciles only for a member who may configure Onboarding and reaches the packet Person', async () => {
		const org = await workflowOrganization();
		const groupId = await org.addGroup();
		const { templateId } = await org.seedTemplate([checkbox('Sign', 0)]);
		const inGroup = await org.seedPacket(await org.addPerson(groupId), { template_id: templateId });
		const outside = await org.seedPacket(await org.addPerson(await org.addGroup()), { template_id: templateId });

		await expect((await reconcilePort(org, 'operate')).reconcile(org.orgId, inGroup, null)).rejects.toMatchObject({
			status: 403
		});
		const scoped = await reconcilePort(org, 'configure', [groupId]);
		await expect(scoped.reconcile(org.orgId, outside, null)).rejects.toMatchObject({ status: 404 });
		expect(await org.stepsOf(inGroup)).toEqual([]);
		expect(await org.stepsOf(outside)).toEqual([]);
		await expect(scoped.reconcile(org.orgId, inGroup, null)).resolves.toMatchObject({ onboarding_id: inGroup });
	});
});
