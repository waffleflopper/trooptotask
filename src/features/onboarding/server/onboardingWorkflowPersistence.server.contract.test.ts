import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { CapabilityLevel, DurableFeatureLane } from '$lib/access/memberAccessShape';
import { disposableSupabase, must, type DisposableSupabase } from '$lib/access/test-support/disposableSupabase.server';
import type { SupabaseClient } from '$lib/server/database';
import type { TablesInsert } from '$lib/server/database.types';
import { createSupabaseOnboardingWorkflowPersistence } from './onboardingWorkflowPersistence.server';

type PacketRow = Partial<Omit<TablesInsert<'personnel_onboardings'>, 'organization_id' | 'personnel_id'>>;
type ProgressRow = Partial<Omit<TablesInsert<'onboarding_step_progress'>, 'organization_id' | 'onboarding_id'>> & {
	step_name: string;
};

let db: DisposableSupabase;

beforeAll(() => {
	db = disposableSupabase();
});

async function workflowOrganization() {
	const orgId = await db.createOrganization();
	const members = new Map<string, Promise<SupabaseClient>>();

	function memberAt(level: CapabilityLevel, lane: DurableFeatureLane = 'onboarding', groupIds?: string[]) {
		const key = `${lane}:${level}:${groupIds?.join(',') ?? ''}`;
		if (!members.has(key)) members.set(key, db.signInMember(orgId, { lane, level, groupIds }));
		return members.get(key)!;
	}

	async function addGroup(name = `Group ${randomUUID()}`) {
		const { id } = await must(db.service.from('groups').insert({ organization_id: orgId, name }).select('id').single());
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
					rows.map((row) => ({
						step_type: 'checkbox',
						notes: [],
						active: true,
						completed: false,
						sort_order: 0,
						...row,
						organization_id: orgId,
						onboarding_id: onboardingId
					}))
				)
				.select('id')
		);
		return saved.map(({ id }) => id);
	}

	async function seedTemplate(name = `Template ${randomUUID()}`) {
		const { id } = await must(
			db.service.from('onboarding_templates').insert({ organization_id: orgId, name }).select('id').single()
		);
		return id;
	}

	return {
		orgId,
		addGroup,
		addPerson,
		seedPacket,
		seedProgress,
		seedTemplate,
		async workflow(level: CapabilityLevel, lane: DurableFeatureLane = 'onboarding', groupIds?: string[]) {
			return createSupabaseOnboardingWorkflowPersistence(await memberAt(level, lane, groupIds), orgId);
		},
		async seedCheckbox(personnelId?: string, row: PacketRow = {}) {
			const packetId = await seedPacket(personnelId ?? (await addPerson()), row);
			const [stepId] = await seedProgress(packetId, [{ step_name: 'Tick' }]);
			return { packetId, stepId };
		},
		async storedProgress(id: string) {
			return must(db.service.from('onboarding_step_progress').select('*').eq('id', id).single());
		}
	};
}

const LATER = '2099-01-01';

describe('Onboarding packets in Postgres', () => {
	it('lists a packet with its steps in step order, and the values the database stores', async () => {
		const org = await workflowOrganization();
		const workflow = await org.workflow('view');
		const templateId = await org.seedTemplate();
		const personnelId = await org.addPerson();
		const packetId = await org.seedPacket(personnelId, { started_at: '2026-03-01', template_id: templateId });
		const [forms, tick, old] = await org.seedProgress(packetId, [
			{
				step_name: 'Forms',
				step_type: 'paperwork',
				stages: ['Issued', 'Filed'],
				current_stage: 'Issued',
				sort_order: 1
			},
			{ step_name: 'Tick', sort_order: 0, notes: [{ text: 'Called', timestamp: '2026-03-02T00:00:00Z', userId: 'u' }] },
			{ step_name: 'Old', sort_order: 2, active: false }
		]);

		const [packet] = await workflow.listPackets('active');

		expect(packet).toEqual({
			id: packetId,
			personnelId,
			startedAt: '2026-03-01',
			completedAt: null,
			cancelledAt: null,
			status: 'in_progress',
			templateId,
			steps: [
				{
					id: tick,
					onboardingId: packetId,
					stepName: 'Tick',
					stepType: 'checkbox',
					trainingTypeId: null,
					stages: null,
					sortOrder: 0,
					completed: false,
					currentStage: null,
					notes: [{ text: 'Called', timestamp: '2026-03-02T00:00:00Z', userId: 'u' }],
					templateStepId: null,
					active: true,
					progressChangedAt: expect.any(String)
				},
				expect.objectContaining({
					id: forms,
					stepType: 'paperwork',
					stages: ['Issued', 'Filed'],
					currentStage: 'Issued',
					sortOrder: 1,
					notes: []
				}),
				expect.objectContaining({ id: old, sortOrder: 2, active: false })
			]
		});
	});

	it('lists active, history or all packets by id, with the dates the database keeps, in its own Organization only', async () => {
		const org = await workflowOrganization();
		const other = await workflowOrganization();
		const workflow = await org.workflow('view');
		const [first, second, third] = await Promise.all([org.addPerson(), org.addPerson(), org.addPerson()]);
		const active = await org.seedPacket(first);
		const completed = await org.seedPacket(second, {
			status: 'completed',
			started_at: '2026-01-01',
			completed_at: '2026-02-01'
		});
		const cancelled = await org.seedPacket(third, { status: 'cancelled', cancelled_at: '2026-03-04T05:06:07Z' });
		await other.seedPacket(await other.addPerson());

		expect((await workflow.listPackets('active')).map((packet) => packet.id)).toEqual([active]);
		expect((await workflow.listPackets('history')).map((packet) => packet.id)).toEqual([completed, cancelled].sort());
		expect((await workflow.listPackets('all')).map((packet) => packet.id)).toEqual(
			[active, completed, cancelled].sort()
		);
		const history = await workflow.listPackets('history');
		expect(history.find((packet) => packet.id === completed)).toMatchObject({
			startedAt: '2026-01-01',
			completedAt: '2026-02-01',
			cancelledAt: null
		});
		expect(Date.parse(history.find((packet) => packet.id === cancelled)!.cancelledAt!)).toBe(
			Date.parse('2026-03-04T05:06:07Z')
		);
	});

	it('lists every packet past one page, steps included', async () => {
		const org = await workflowOrganization();
		const workflow = await org.workflow('view');
		const personnelId = await org.addPerson();
		const saved = await must(
			db.service
				.from('personnel_onboardings')
				.insert(
					Array.from({ length: 1001 }, () => ({
						organization_id: org.orgId,
						personnel_id: personnelId,
						status: 'completed',
						completed_at: '2026-02-01'
					}))
				)
				.select('id')
		);
		const [stepId] = await org.seedProgress(saved[1000].id, [{ step_name: 'Last' }]);

		const packets = await workflow.listPackets('history');

		expect(packets.map((packet) => packet.id)).toEqual(saved.map((row) => row.id).sort());
		expect(packets.find((packet) => packet.steps.length === 1)?.steps[0].id).toBe(stepId);
	});

	it('lists the in-progress packets and the People who have one, narrowed by the People it is given', async () => {
		const org = await workflowOrganization();
		const other = await workflowOrganization();
		const workflow = await org.workflow('view');
		const [onboarding, finished, waiting] = await Promise.all([org.addPerson(), org.addPerson(), org.addPerson()]);
		const active = await org.seedPacket(onboarding);
		await org.seedPacket(finished, { status: 'completed', completed_at: '2026-02-01' });
		await org.seedPacket(waiting);
		await other.seedPacket(await other.addPerson());

		expect((await workflow.listSavedActivePackets()).map((packet) => packet.id)).toContain(active);
		expect((await workflow.listSavedActivePackets()).map((packet) => packet.personnelId).sort()).toEqual(
			[onboarding, waiting].sort()
		);
		expect((await workflow.listActivePacketPersonnelIds()).sort()).toEqual([onboarding, waiting].sort());
		expect(await workflow.listActivePacketPersonnelIds([onboarding, finished, randomUUID()])).toEqual([onboarding]);
		expect(await workflow.listActivePacketPersonnelIds([])).toEqual([]);
	});

	it('lists the completions on or after a day, with their start and completion days', async () => {
		const org = await workflowOrganization();
		const other = await workflowOrganization();
		const workflow = await org.workflow('view');
		const person = await org.addPerson();
		await org.seedPacket(person, { status: 'completed', started_at: '2026-01-01', completed_at: '2026-02-01' });
		await org.seedPacket(person, { status: 'completed', started_at: '2026-01-10', completed_at: '2026-03-01' });
		await org.seedPacket(person, { status: 'completed', started_at: '2025-12-01', completed_at: '2026-01-31' });
		await org.seedPacket(person, { status: 'cancelled', cancelled_at: '2026-03-05T00:00:00Z' });
		await org.seedPacket(await org.addPerson());
		const stranger = await other.addPerson();
		await other.seedPacket(stranger, { status: 'completed', started_at: '2026-01-01', completed_at: '2026-02-15' });

		const completions = await workflow.listCompletionsSince('2026-02-01');

		expect(completions.toSorted((a, b) => a.completedAt.localeCompare(b.completedAt))).toEqual([
			{ startedAt: '2026-01-01', completedAt: '2026-02-01' },
			{ startedAt: '2026-01-10', completedAt: '2026-03-01' }
		]);
		expect(await workflow.listCompletionsSince(LATER)).toEqual([]);
	});

	it('finds the packet and step references, and nothing for a missing or foreign one', async () => {
		const org = await workflowOrganization();
		const other = await workflowOrganization();
		const workflow = await org.workflow('view');
		const templateId = await org.seedTemplate();
		const personnelId = await org.addPerson();
		const packetId = await org.seedPacket(personnelId, { template_id: templateId });
		const [stepId, retiredId] = await org.seedProgress(packetId, [
			{ step_name: 'Forms', step_type: 'paperwork', stages: ['Issued', 'Filed'], current_stage: 'Issued' },
			{ step_name: 'Old', active: false }
		]);
		const foreign = await other.seedCheckbox();

		expect(await workflow.findPacketReference(packetId)).toEqual({
			id: packetId,
			personnelId,
			status: 'in_progress',
			templateId
		});
		expect(await workflow.findStepReference(stepId)).toEqual({
			id: stepId,
			onboardingId: packetId,
			stepName: 'Forms',
			stepType: 'paperwork',
			stages: ['Issued', 'Filed'],
			completed: false,
			currentStage: 'Issued',
			active: true
		});
		expect((await workflow.findStepReference(retiredId))?.active).toBe(false);
		expect(await workflow.findPacketReference(foreign.packetId)).toBeNull();
		expect(await workflow.findStepReference(foreign.stepId)).toBeNull();
		expect(await workflow.findPacketReference(randomUUID())).toBeNull();
		expect(await workflow.findStepReference(randomUUID())).toBeNull();
	});

	it('finds the latest packet of a Person that was not cancelled, newest start first and the larger id on a tie', async () => {
		const org = await workflowOrganization();
		const other = await workflowOrganization();
		const workflow = await org.workflow('view');
		const person = await org.addPerson();
		const done = { status: 'completed', completed_at: '2026-06-01' };
		await org.seedPacket(person, { ...done, started_at: '2023-01-01' });
		const tied = [
			await org.seedPacket(person, { ...done, started_at: '2024-05-01' }),
			await org.seedPacket(person, { ...done, started_at: '2024-05-01' })
		];
		const larger = tied.toSorted().at(-1)!;
		await org.seedPacket(person, {
			status: 'cancelled',
			started_at: '2025-01-01',
			cancelled_at: '2025-01-02T00:00:00Z'
		});
		await org.seedPacket(await org.addPerson(), { started_at: '2026-01-01' });
		await other.seedPacket(await other.addPerson(), { started_at: '2026-02-01' });
		const [stepId] = await org.seedProgress(larger, [{ step_name: 'Tick' }]);

		const latest = await workflow.findLatestPacketForPersonnel(person);

		expect(latest?.id).toBe(larger);
		expect(latest?.steps.map((step) => step.id)).toEqual([stepId]);
		expect(await workflow.findLatestPacketForPersonnel(randomUUID())).toBeNull();
	});

	it('ignores a Person whose only packet was cancelled, and takes an in-progress packet over an older completed one', async () => {
		const org = await workflowOrganization();
		const workflow = await org.workflow('view');
		const cancelledOnly = await org.addPerson();
		const restarted = await org.addPerson();
		await org.seedPacket(cancelledOnly, { status: 'cancelled', cancelled_at: '2026-01-02T00:00:00Z' });
		await org.seedPacket(restarted, { status: 'completed', started_at: '2025-01-01', completed_at: '2025-02-01' });
		const current = await org.seedPacket(restarted, { started_at: '2026-01-01' });

		expect(await workflow.findLatestPacketForPersonnel(cancelledOnly)).toBeNull();
		expect((await workflow.findLatestPacketForPersonnel(restarted))?.id).toBe(current);
	});

	it('counts the in-progress packets of each template, zero for one with none, in its own Organization only', async () => {
		const org = await workflowOrganization();
		const other = await workflowOrganization();
		const workflow = await org.workflow('view');
		const [busy, quiet, empty] = [await org.seedTemplate(), await org.seedTemplate(), await org.seedTemplate()];
		await org.seedPacket(await org.addPerson(), { template_id: busy });
		await org.seedPacket(await org.addPerson(), { template_id: busy });
		await org.seedPacket(await org.addPerson(), { template_id: quiet });
		await org.seedPacket(await org.addPerson(), { template_id: busy, status: 'completed', completed_at: '2026-02-01' });
		const closing = await org.seedPacket(await org.addPerson(), { template_id: busy });
		await db.service.from('personnel_onboardings').update({ status: 'cancelled' }).eq('id', closing);
		await org.seedPacket(await org.addPerson());
		const foreign = await other.seedTemplate();
		await other.seedPacket(await other.addPerson(), { template_id: foreign });

		expect(await workflow.countActivePacketsByTemplate()).toEqual({ [busy]: 2, [quiet]: 1, [empty]: 0 });
	});
});

describe('Onboarding step progress in Postgres', () => {
	it('ticks and clears a checkbox, and dates the change only when the value moves', async () => {
		const org = await workflowOrganization();
		const workflow = await org.workflow('operate');
		const { packetId, stepId } = await org.seedCheckbox();
		const before = (await org.storedProgress(stepId)).progress_changed_at;

		const ticked = await workflow.saveCheckboxCompletion(stepId, true);
		const again = await workflow.saveCheckboxCompletion(stepId, true);
		const cleared = await workflow.saveCheckboxCompletion(stepId, false);

		expect(ticked).toEqual({
			id: stepId,
			onboardingId: packetId,
			stepName: 'Tick',
			stepType: 'checkbox',
			completed: true,
			currentStage: null,
			progressChangedAt: expect.any(String)
		});
		expect(Date.parse(ticked.progressChangedAt)).toBeGreaterThan(Date.parse(before));
		expect(again).toEqual(ticked);
		expect(cleared.completed).toBe(false);
		expect(Date.parse(cleared.progressChangedAt)).toBeGreaterThan(Date.parse(ticked.progressChangedAt));
		expect((await org.storedProgress(stepId)).completed).toBe(false);
	});

	it('saves a Paperwork stage, completes the step exactly at the last stage, and dates each move', async () => {
		const org = await workflowOrganization();
		const workflow = await org.workflow('operate');
		const packetId = await org.seedPacket(await org.addPerson());
		const [stepId] = await org.seedProgress(packetId, [
			{ step_name: 'Forms', step_type: 'paperwork', stages: ['Issued', 'Filed', 'Signed'], current_stage: 'Issued' }
		]);

		const middle = await workflow.savePaperworkProgress(stepId, 'Filed', false);
		const last = await workflow.savePaperworkProgress(stepId, 'Signed', true);
		const back = await workflow.savePaperworkProgress(stepId, 'Issued', false);

		expect(middle).toMatchObject({ id: stepId, stepType: 'paperwork', completed: false, currentStage: 'Filed' });
		expect(last).toMatchObject({ completed: true, currentStage: 'Signed' });
		expect(back).toMatchObject({ completed: false, currentStage: 'Issued' });
		expect(Date.parse(last.progressChangedAt)).toBeGreaterThan(Date.parse(middle.progressChangedAt));
		expect(Date.parse(back.progressChangedAt)).toBeGreaterThan(Date.parse(last.progressChangedAt));
	});

	it('refuses a stage that is not its own, a completion that does not match the last stage, and a step type it does not move', async () => {
		const org = await workflowOrganization();
		const workflow = await org.workflow('operate');
		const packetId = await org.seedPacket(await org.addPerson());
		const [paperwork, checkbox, training] = await org.seedProgress(packetId, [
			{ step_name: 'Forms', step_type: 'paperwork', stages: ['Issued', 'Signed'], current_stage: 'Issued' },
			{ step_name: 'Tick' },
			{ step_name: 'Course', step_type: 'training' }
		]);
		const mismatch = (type: string) => ({ message: `Onboarding progress does not match the ${type} step` });

		await expect(workflow.savePaperworkProgress(paperwork, 'Missing', false)).rejects.toMatchObject(
			mismatch('paperwork')
		);
		await expect(workflow.savePaperworkProgress(paperwork, 'Signed', false)).rejects.toMatchObject(
			mismatch('paperwork')
		);
		await expect(workflow.savePaperworkProgress(paperwork, 'Issued', true)).rejects.toMatchObject(
			mismatch('paperwork')
		);
		await expect(workflow.savePaperworkProgress(checkbox, 'Issued', true)).rejects.toMatchObject(mismatch('checkbox'));
		await expect(workflow.saveCheckboxCompletion(training, true)).rejects.toMatchObject(mismatch('training'));
		await expect(workflow.saveCheckboxCompletion(paperwork, true)).rejects.toMatchObject(mismatch('paperwork'));

		expect(await org.storedProgress(paperwork)).toMatchObject({ completed: false, current_stage: 'Issued' });
		expect(await org.storedProgress(checkbox)).toMatchObject({ completed: false, current_stage: null });
		expect((await org.storedProgress(training)).completed).toBe(false);
	});

	it.each([
		['completed', { status: 'completed', completed_at: '2026-02-01' }],
		['cancelled', { status: 'cancelled', cancelled_at: '2026-02-01T00:00:00Z' }]
	])(
		'refuses a change to the steps of a %s packet with 409, and accepts the value they already hold',
		async (status, row) => {
			const org = await workflowOrganization();
			const workflow = await org.workflow('operate');
			const packetId = await org.seedPacket(await org.addPerson(), row);
			const [tick, forms] = await org.seedProgress(packetId, [
				{ step_name: 'Tick' },
				{ step_name: 'Forms', step_type: 'paperwork', stages: ['Issued', 'Filed'], current_stage: 'Issued' }
			]);
			const refusal = {
				status: 409,
				message: `This onboarding is ${status}, so its step progress can no longer change`
			};

			await expect(workflow.saveCheckboxCompletion(tick, true)).rejects.toMatchObject(refusal);
			await expect(workflow.savePaperworkProgress(forms, 'Filed', true)).rejects.toMatchObject(refusal);
			expect(await workflow.saveCheckboxCompletion(tick, false)).toMatchObject({ completed: false });
			expect((await org.storedProgress(tick)).completed).toBe(false);
			expect((await org.storedProgress(forms)).current_stage).toBe('Issued');
		}
	);

	it('refuses a missing or foreign step without saving, and leaves the error a server fault', async () => {
		const org = await workflowOrganization();
		const other = await workflowOrganization();
		const workflow = await org.workflow('operate');
		const foreign = await other.seedCheckbox();

		const missing = await workflow.saveCheckboxCompletion(randomUUID(), true).catch((error: unknown) => error);
		const stranger = await workflow.saveCheckboxCompletion(foreign.stepId, true).catch((error: unknown) => error);

		expect(missing).toBeInstanceOf(Error);
		expect(missing).not.toHaveProperty('status');
		expect(stranger).toBeInstanceOf(Error);
		expect((await other.storedProgress(foreign.stepId)).completed).toBe(false);
	});
});

describe('Onboarding workflow access in Postgres', () => {
	it('lets an Onboarding or Personnel viewer read packets, shows none to a member without either, and lets only an operator save', async () => {
		const org = await workflowOrganization();
		const { packetId, stepId } = await org.seedCheckbox();

		for (const reader of [await org.workflow('view'), await org.workflow('view', 'personnel')]) {
			expect((await reader.listPackets('all')).map((packet) => packet.id)).toEqual([packetId]);
			expect((await reader.findStepReference(stepId))?.id).toBe(stepId);
			await expect(reader.saveCheckboxCompletion(stepId, true)).rejects.toThrow();
		}
		const outsider = await org.workflow('none');
		expect(await outsider.listPackets('all')).toEqual([]);
		expect(await outsider.findPacketReference(packetId)).toBeNull();
		expect(await outsider.countActivePacketsByTemplate()).toEqual({});
		expect((await org.storedProgress(stepId)).completed).toBe(false);

		expect((await (await org.workflow('operate')).saveCheckboxCompletion(stepId, true)).completed).toBe(true);
	});

	it('shows a Group-scoped member only the packets of People in their Groups, and refuses their saves elsewhere', async () => {
		const org = await workflowOrganization();
		const alpha = await org.addGroup();
		const bravo = await org.addGroup();
		const template = await org.seedTemplate();
		const inAlpha = await org.seedCheckbox(await org.addPerson(alpha), { template_id: template });
		const inBravo = await org.seedCheckbox(await org.addPerson(bravo), { template_id: template });
		const ungrouped = await org.seedCheckbox(await org.addPerson(null), { template_id: template });
		const scoped = await org.workflow('operate', 'onboarding', [alpha]);
		const wide = await org.workflow('operate');

		expect((await scoped.listPackets('all')).map((packet) => packet.id)).toEqual([inAlpha.packetId]);
		expect((await wide.listPackets('all')).map((packet) => packet.id)).toEqual(
			[inAlpha.packetId, inBravo.packetId, ungrouped.packetId].sort()
		);
		expect(await scoped.findPacketReference(inBravo.packetId)).toBeNull();
		expect(await scoped.findStepReference(ungrouped.stepId)).toBeNull();
		expect(await scoped.countActivePacketsByTemplate()).toEqual({ [template]: 1 });
		expect(await wide.countActivePacketsByTemplate()).toEqual({ [template]: 3 });
		expect((await scoped.listActivePacketPersonnelIds()).length).toBe(1);
		expect((await scoped.saveCheckboxCompletion(inAlpha.stepId, true)).completed).toBe(true);
		await expect(scoped.saveCheckboxCompletion(inBravo.stepId, true)).rejects.toThrow();
		await expect(scoped.saveCheckboxCompletion(ungrouped.stepId, true)).rejects.toThrow();
		expect((await org.storedProgress(inBravo.stepId)).completed).toBe(false);
	});

	it('keeps an operator of two Organizations to the one the adapter was opened for', async () => {
		const first = await workflowOrganization();
		const second = await workflowOrganization();
		const client = await db.signInMember([first.orgId, second.orgId], { lane: 'onboarding', level: 'operate' });
		const inFirst = createSupabaseOnboardingWorkflowPersistence(client, first.orgId);
		const mine = await first.seedCheckbox();
		const theirs = await second.seedCheckbox();

		expect((await inFirst.listPackets('all')).map((packet) => packet.id)).toEqual([mine.packetId]);
		expect(await inFirst.findPacketReference(theirs.packetId)).toBeNull();
		expect(await inFirst.findStepReference(theirs.stepId)).toBeNull();
		expect(await inFirst.listActivePacketPersonnelIds()).toHaveLength(1);
		await expect(inFirst.saveCheckboxCompletion(theirs.stepId, true)).rejects.toThrow();
		expect((await second.storedProgress(theirs.stepId)).completed).toBe(false);
	});
});
