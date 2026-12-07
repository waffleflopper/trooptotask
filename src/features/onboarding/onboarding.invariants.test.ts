import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { createWritePortsContext } from '$features/onboarding/server/onboardingPersistence.test-support.server';
import type {
	OnboardingLifecycleTransitionPort,
	OnboardingLifecycleTransitionResult,
	OnboardingPacketCreationPort
} from '$features/onboarding/contracts';
import type {
	OnboardingStatus,
	OnboardingStepProgress,
	OnboardingStepType,
	OnboardingTemplate,
	OnboardingTemplateStep,
	PersonnelOnboarding
} from '$features/onboarding/onboarding.types';
import { getProgress } from '$features/onboarding/onboardingProgress';
import { buildHistory, finalSteps } from '$features/onboarding/onboardingHistory';
import { buildPacketMatrix } from '$features/onboarding/onboardingMatrix';
import { activeStepsInOrder, isStepStalled, summarizePacket, type Today } from '$features/onboarding/onboardingStatus';
import { describeTemplateSync, syncTemplatePackets } from '$features/onboarding/templateSync';
import {
	cancelOnboarding,
	completeOnboarding,
	reopenOnboarding,
	startOnboardingBatch
} from '$features/onboarding/server/onboardingLifecycle.server';
import { advanceStage, toggleCheckbox } from '$features/onboarding/server/onboardingStepProgress.server';
import {
	createOnboardingTemplateStep,
	updateOnboardingTemplateStep
} from '$features/onboarding/server/onboardingTemplateOperations.server';
import { toPacket } from '$features/onboarding/server/onboardingPersistenceMapping.server';

const ORG = 'test-org';
const TODAY: Today = { date: '2026-06-15', timeZone: 'UTC' };
const TEMPLATE_ID = '00000000-0000-4000-8000-0000000000a1';
const TEMPLATE_STEP_ID = '00000000-0000-4000-8000-0000000000a2';
const ONBOARDING_ID = '00000000-0000-4000-8000-0000000000a3';
const PEOPLE = Array.from({ length: 6 }, (_, index) => `00000000-0000-4000-8000-0000000001${index}0`);
const STAGES = ['with soldier', 'submitted', 'approved'];
const STEP_TYPES: OnboardingStepType[] = ['checkbox', 'paperwork', 'training'];
const STATUSES: OnboardingStatus[] = ['in_progress', 'completed', 'cancelled'];

function step(overrides: Partial<OnboardingStepProgress> & { id: string }): OnboardingStepProgress {
	return {
		onboardingId: 'packet',
		stepName: overrides.id,
		stepType: 'checkbox',
		trainingTypeId: null,
		stages: null,
		sortOrder: 0,
		completed: false,
		currentStage: null,
		notes: [],
		templateStepId: null,
		active: true,
		progressChangedAt: '2026-06-01T12:00:00Z',
		...overrides
	};
}

function packet(steps: OnboardingStepProgress[], overrides: Partial<PersonnelOnboarding> = {}): PersonnelOnboarding {
	return {
		id: 'packet',
		personnelId: 'person',
		startedAt: '2026-06-01',
		completedAt: null,
		cancelledAt: null,
		status: 'in_progress',
		steps,
		templateId: TEMPLATE_ID,
		...overrides
	};
}

const progressStep = fc
	.record({
		stepType: fc.constantFrom(...STEP_TYPES),
		stageIndex: fc.option(fc.integer({ min: 0, max: STAGES.length - 1 }), { nil: null }),
		sortOrder: fc.integer({ min: 0, max: 5 }),
		completed: fc.boolean(),
		active: fc.boolean(),
		changedDaysAgo: fc.oneof(fc.constantFrom(6, 7, 8), fc.integer({ min: -3, max: 30 })),
		column: fc.integer({ min: 0, max: 3 })
	})
	.map((fields) => ({
		stepType: fields.stepType,
		stages: fields.stepType === 'paperwork' ? STAGES : null,
		currentStage: fields.stepType === 'paperwork' && fields.stageIndex !== null ? STAGES[fields.stageIndex] : null,
		sortOrder: fields.sortOrder,
		completed: fields.completed,
		active: fields.active,
		progressChangedAt: new Date(
			Date.parse(`${TODAY.date}T12:00:00Z`) - fields.changedDaysAgo * 86_400_000
		).toISOString(),
		templateStepId: `column-${fields.column}`
	}));

const generatedPacket = fc
	.array(progressStep, { maxLength: 8 })
	.map((steps) => packet(steps.map((fields, index) => step({ id: `step-${index}`, ...fields }))));

function seedCheckboxTemplate(ctx: ReturnType<typeof createWritePortsContext>) {
	ctx.store.seed('onboarding_templates', [{ id: TEMPLATE_ID, name: 'New Soldier', organization_id: ORG }]);
	ctx.store.seed('onboarding_template_steps', [
		{
			id: TEMPLATE_STEP_ID,
			template_id: TEMPLATE_ID,
			name: 'Get ID card',
			step_type: 'checkbox',
			training_type_id: null,
			stages: null,
			sort_order: 0,
			organization_id: ORG
		}
	]);
}

function seedProgressStep(
	ctx: ReturnType<typeof createWritePortsContext>,
	stepType: OnboardingStepType,
	stages: string[] | null
) {
	ctx.store.seed('onboarding_step_progress', [
		{
			id: 'step-1',
			onboarding_id: ONBOARDING_ID,
			step_name: 'Step',
			step_type: stepType,
			training_type_id: stepType === 'training' ? 'tt-cpr' : null,
			stages,
			sort_order: 0,
			completed: false,
			current_stage: stages?.[0] ?? null,
			notes: [],
			template_step_id: TEMPLATE_STEP_ID,
			active: true,
			organization_id: ORG
		}
	]);
}

type StepEvent = { kind: 'toggle'; completed: boolean } | { kind: 'advance'; stage: string };
const STEP_EVENTS: StepEvent[] = [
	{ kind: 'toggle', completed: true },
	{ kind: 'toggle', completed: false },
	...STAGES.map((stage): StepEvent => ({ kind: 'advance', stage })),
	{ kind: 'advance', stage: 'not a stage' }
];

describe('onboarding invariants', () => {
	it('PROVEN by exhaustion: progress counts agree across getProgress, summarizePacket and buildHistory for every (active, completed) assignment of up to four steps', () => {
		const flags = [
			[false, false],
			[false, true],
			[true, false],
			[true, true]
		] as const;
		let checked = 0;
		for (let length = 0; length <= 4; length++) {
			for (let code = 0; code < 4 ** length; code++) {
				const steps = Array.from({ length }, (_, index) => {
					const [active, completed] = flags[Math.floor(code / 4 ** index) % 4];
					return step({ id: `step-${index}`, active, completed });
				});
				const activeCount = steps.filter((item) => item.active).length;
				const activeDone = steps.filter((item) => item.active && item.completed).length;
				const progress = getProgress(packet(steps));
				const summary = summarizePacket(packet(steps), TODAY);
				const [row] = buildHistory(
					[packet(steps, { status: 'completed', completedAt: '2026-06-10' })],
					TODAY.date,
					'UTC'
				).rows;
				if (
					progress.total !== activeCount ||
					progress.completed !== activeDone ||
					summary.total !== activeCount ||
					summary.done !== activeDone ||
					row.total !== activeCount ||
					row.done !== activeDone
				) {
					expect.fail(`steps ${JSON.stringify(steps.map((item) => [item.active, item.completed]))} disagree`);
				}
				checked++;
			}
		}
		expect(checked).toBe(341);
	});

	it('PROVEN by exhaustion: a step accepts only the progress events its type allows, and paperwork completes exactly at the last stage', async () => {
		for (const stepType of STEP_TYPES) {
			for (const trainingOff of [false, true]) {
				for (const event of STEP_EVENTS) {
					const ctx = createWritePortsContext(trainingOff ? { disabledFeatures: ['training'] } : undefined);
					const stages = stepType === 'paperwork' ? STAGES : null;
					seedProgressStep(ctx, stepType, stages);
					const allowed =
						event.kind === 'toggle'
							? stepType === 'checkbox' || (stepType === 'training' && trainingOff)
							: stepType === 'paperwork' && STAGES.includes(event.stage);
					const run =
						event.kind === 'toggle'
							? toggleCheckbox(ctx, { stepId: 'step-1', completed: event.completed })
							: advanceStage(ctx, { stepId: 'step-1', stageName: event.stage });
					const label = `${stepType} training-off=${trainingOff} ${JSON.stringify(event)}`;
					if (!allowed) {
						await expect(run, label).rejects.toMatchObject({ status: 400 });
						const saved = await ctx.store.findOne<{ completed: boolean; current_stage: string | null }>(
							'onboarding_step_progress',
							ORG,
							{ id: 'step-1' }
						);
						expect(saved, label).toMatchObject({ completed: false, current_stage: stages?.[0] ?? null });
						continue;
					}
					const result = await run;
					const expectedCompleted =
						event.kind === 'toggle' ? event.completed : event.stage === STAGES[STAGES.length - 1];
					expect(result.completed, label).toBe(expectedCompleted);
					const saved = await ctx.store.findOne<{ completed: boolean; current_stage: string | null }>(
						'onboarding_step_progress',
						ORG,
						{ id: 'step-1' }
					);
					expect(saved, label).toMatchObject({
						completed: expectedCompleted,
						current_stage: event.kind === 'advance' ? event.stage : (stages?.[0] ?? null)
					});
				}
			}
		}
	});

	it('PROVEN by exhaustion: a packet moves only in_progress -> completed, in_progress -> cancelled and cancelled -> in_progress', async () => {
		const savedFor: Record<string, OnboardingLifecycleTransitionResult> = {
			cancel: { id: ONBOARDING_ID, status: 'cancelled', cancelled_at: '2026-06-15T12:00:00Z', completed_at: null },
			reopen: { id: ONBOARDING_ID, status: 'in_progress', cancelled_at: null, completed_at: null },
			complete: {
				id: ONBOARDING_ID,
				status: 'completed',
				cancelled_at: null,
				completed_at: TODAY.date,
				incomplete: [{ count: 0 }]
			}
		};
		const events = {
			cancel: (ctx: Parameters<typeof cancelOnboarding>[0]) => cancelOnboarding(ctx, ONBOARDING_ID),
			reopen: (ctx: Parameters<typeof reopenOnboarding>[0]) => reopenOnboarding(ctx, ONBOARDING_ID),
			complete: (ctx: Parameters<typeof completeOnboarding>[0]) => completeOnboarding(ctx, ONBOARDING_ID, TODAY.date)
		};
		const allowed = new Set(['in_progress:cancel', 'in_progress:complete', 'cancelled:reopen']);
		for (const status of STATUSES) {
			for (const [event, run] of Object.entries(events)) {
				const transition = vi.fn<OnboardingLifecycleTransitionPort['transition']>().mockResolvedValue(savedFor[event]);
				const ctx = createWritePortsContext({ auth: { role: 'owner' }, onboardingLifecycleTransition: { transition } });
				ctx.store.seed('personnel_onboardings', [
					{
						id: ONBOARDING_ID,
						personnel_id: PEOPLE[0],
						template_id: TEMPLATE_ID,
						status,
						started_at: '2026-06-01',
						completed_at: null,
						cancelled_at: null,
						organization_id: ORG
					}
				]);
				const label = `${status} + ${event}`;
				if (allowed.has(`${status}:${event}`)) {
					await expect(run(ctx), label).resolves.toMatchObject({ status: savedFor[event].status });
					expect(transition, label).toHaveBeenCalledTimes(1);
				} else {
					await expect(run(ctx), label).rejects.toMatchObject({ status: 400 });
					expect(transition, label).not.toHaveBeenCalled();
				}
			}
		}
	});

	it('PROVEN by exhaustion: a step is stalled exactly when it is an active, open paperwork step sitting at a stage for seven or more days', () => {
		for (const stepType of STEP_TYPES) {
			for (const active of [false, true]) {
				for (const completed of [false, true]) {
					for (const currentStage of [null, ...STAGES]) {
						for (let daysAgo = -3; daysAgo <= 30; daysAgo++) {
							const candidate = step({
								id: 'step',
								stepType,
								active,
								completed,
								stages: STAGES,
								currentStage,
								progressChangedAt: new Date(Date.parse(`${TODAY.date}T23:59:59Z`) - daysAgo * 86_400_000).toISOString()
							});
							const expected =
								active && !completed && stepType === 'paperwork' && currentStage !== null && daysAgo >= 7;
							if (isStepStalled(candidate, TODAY) !== expected) {
								expect.fail(
									`${JSON.stringify({ stepType, active, completed, currentStage, daysAgo })} -> ${!expected}`
								);
							}
						}
					}
				}
			}
		}
	});

	it('startOnboardingBatch returns one outcome per distinct person and never creates a second active packet', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.array(fc.constantFrom(...PEOPLE), { minLength: 1, maxLength: 10 }),
				fc.subarray(PEOPLE),
				async (requested, active) => {
					const create = vi.fn<OnboardingPacketCreationPort['create']>(async (_org, input) => ({
						onboarding: {
							id: `packet-${input.personnelId}`,
							personnel_id: input.personnelId,
							template_id: TEMPLATE_ID,
							status: 'in_progress',
							started_at: input.startedAt,
							completed_at: null,
							cancelled_at: null
						},
						steps: []
					}));
					const ctx = createWritePortsContext({ auth: { role: 'owner' }, onboardingPacketCreation: { create } });
					ctx.store.seed(
						'personnel',
						PEOPLE.map((id) => ({ id, group_id: null, organization_id: ORG }))
					);
					seedCheckboxTemplate(ctx);
					ctx.store.seed(
						'personnel_onboardings',
						active.map((personnelId, index) => ({
							id: `active-${index}`,
							personnel_id: personnelId,
							template_id: TEMPLATE_ID,
							status: 'in_progress',
							started_at: '2026-06-01',
							completed_at: null,
							cancelled_at: null,
							organization_id: ORG
						}))
					);

					const { results } = await startOnboardingBatch(ctx, {
						personnelIds: requested,
						templateId: TEMPLATE_ID,
						startedAt: TODAY.date
					});

					const distinct = [...new Set(requested)];
					expect(results.map((result) => result.personnelId)).toEqual(distinct);
					for (const result of results) {
						expect(result.outcome).toBe(active.includes(result.personnelId) ? 'already_onboarding' : 'started');
					}
					const created = create.mock.calls.map(([, input]) => input.personnelId);
					expect(created.toSorted()).toEqual(distinct.filter((id) => !active.includes(id)).toSorted());
				}
			),
			{ numRuns: 60 }
		);
	});

	it('summarizePacket status, stall count and matrix column counts agree with the steps', () => {
		const template: OnboardingTemplate = {
			id: TEMPLATE_ID,
			orgId: ORG,
			name: 'New Soldier',
			description: null,
			createdAt: null,
			isDefault: true
		};
		const columns: OnboardingTemplateStep[] = [0, 1, 2, 3].map((index) => ({
			id: `column-${index}`,
			templateId: TEMPLATE_ID,
			name: `Column ${index}`,
			description: null,
			stepType: 'checkbox',
			trainingTypeId: null,
			stages: null,
			sortOrder: index
		}));
		fc.assert(
			fc.property(generatedPacket, (onboarding) => {
				const open = onboarding.steps.filter((item) => item.active && !item.completed);
				const daysAtStage = (item: OnboardingStepProgress) =>
					(Date.parse(TODAY.date) - Date.parse(item.progressChangedAt.slice(0, 10))) / 86_400_000;
				const stalled = open.filter(
					(item) => item.stepType === 'paperwork' && item.currentStage !== null && daysAtStage(item) >= 7
				);
				const summary = summarizePacket(onboarding, TODAY);
				expect(open.filter((item) => isStepStalled(item, TODAY))).toEqual(stalled);
				expect(summary.stalledCount).toBe(stalled.length);
				expect(summary.done).toBe(onboarding.steps.filter((item) => item.active).length - open.length);
				expect(summary.status).toBe(
					stalled.length > 0 ? 'stalled' : open.length === 0 ? 'ready' : summary.done === 0 ? 'new' : 'on_track'
				);
				const key = (item: OnboardingStepProgress) => `${String(item.sortOrder).padStart(4, '0')}\u0000${item.id}`;
				const ordered = [...open].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
				const longest = ordered
					.filter((item) => stalled.includes(item))
					.reduce<OnboardingStepProgress | null>(
						(best, item) => (best === null || daysAtStage(item) > daysAtStage(best) ? item : best),
						null
					);
				expect(summary.focus).toBe(longest ?? ordered[0] ?? null);

				const [grid] = buildPacketMatrix([onboarding], [template], columns, TODAY).grids;
				for (const column of grid.columns) {
					const shown = onboarding.steps.find((item) => item.active && item.templateStepId === column.id);
					expect(column.open).toBe(shown && !shown.completed ? 1 : 0);
					expect(column.stalled).toBe(shown && stalled.includes(shown) ? 1 : 0);
				}
			})
		);
	});

	it('syncTemplatePackets resyncs each permitted packet once and counts each as synced, outside access or failed', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.array(fc.record({ mayManage: fc.boolean(), succeeds: fc.boolean() }), { maxLength: 12 }),
				fc.integer({ min: 0, max: 15 }),
				async (specs, counted) => {
					const packets = specs.map((_, index) => packet([], { id: `packet-${index}` }));
					const resync = vi.fn(async (id: string) => ({ success: specs[Number(id.slice(7))].succeeds }));
					const result = await syncTemplatePackets({
						packets,
						counted,
						mayManage: (item) => specs[Number(item.id.slice(7))].mayManage,
						resync
					});
					const permitted = packets.filter((_, index) => specs[index].mayManage).map((item) => item.id);
					expect(resync.mock.calls.map(([id]) => id).toSorted()).toEqual(permitted.toSorted());
					const total = Math.max(counted, specs.length);
					const synced = specs.filter((spec) => spec.mayManage && spec.succeeds).length;
					const failedResyncs = specs.filter((spec) => spec.mayManage && !spec.succeeds).length;
					expect(result).toEqual({
						total,
						synced,
						outsideAccess: specs.filter((spec) => !spec.mayManage).length,
						failed: failedResyncs + (total - specs.length)
					});
					expect(describeTemplateSync(result).startsWith(`Synced ${total} packet`)).toBe(total > 0 && synced === total);
				}
			)
		);
	});

	it('HOLDS (tested): a step takes progress only while its packet is in progress, and a completed or cancelled packet refuses with a conflict and keeps what it closed with', async () => {
		for (const status of STATUSES) {
			for (const stepType of ['checkbox', 'paperwork'] as const) {
				const ctx = createWritePortsContext();
				ctx.store.seed('personnel_onboardings', [
					{
						id: ONBOARDING_ID,
						personnel_id: PEOPLE[0],
						template_id: TEMPLATE_ID,
						status,
						started_at: '2026-06-01',
						completed_at: status === 'completed' ? '2026-06-10' : null,
						cancelled_at: status === 'cancelled' ? '2026-06-10T12:00:00Z' : null,
						organization_id: ORG
					}
				]);
				seedProgressStep(ctx, stepType, stepType === 'paperwork' ? STAGES : null);
				const label = `${status} ${stepType}`;
				const run =
					stepType === 'checkbox'
						? toggleCheckbox(ctx, { stepId: 'step-1', completed: true })
						: advanceStage(ctx, { stepId: 'step-1', stageName: STAGES[STAGES.length - 1] });
				if (status === 'in_progress') {
					await expect(run, label).resolves.toMatchObject({ completed: true });
					continue;
				}
				await expect(run, label).rejects.toMatchObject({
					status: 409,
					message: `This onboarding is ${status}, so its step progress can no longer change`
				});
				const saved = await ctx.store.findOne<{ completed: boolean; current_stage: string | null }>(
					'onboarding_step_progress',
					ORG,
					{ id: 'step-1' }
				);
				expect(saved, label).toMatchObject({
					completed: false,
					current_stage: stepType === 'paperwork' ? STAGES[0] : null
				});
			}
		}
	});

	it('HOLDS (tested): a paperwork step refuses a stage list that repeats a name, so each stage names one position', async () => {
		const ctx = createWritePortsContext();
		ctx.store.seed('onboarding_templates', [{ id: TEMPLATE_ID, name: 'New Soldier', organization_id: ORG }]);
		const create = (stages: string[]) =>
			createOnboardingTemplateStep(ctx, {
				templateId: TEMPLATE_ID,
				name: 'Security clearance',
				stepType: 'paperwork',
				stages
			});
		await expect(create(['Submitted', 'Returned for fix', 'Submitted'])).rejects.toMatchObject({ status: 400 });
		await expect(create(['Submitted', 'Returned for fix', ' Submitted '])).rejects.toMatchObject({ status: 400 });
		const definition = await create(['Submitted', 'Returned for fix', 'Resubmitted']);
		expect(definition.stages).toEqual(['Submitted', 'Returned for fix', 'Resubmitted']);

		await expect(
			updateOnboardingTemplateStep(ctx, { id: definition.id, stages: ['Submitted', 'Submitted'] })
		).rejects.toMatchObject({ status: 400 });
		expect((await ctx.onboardingCatalog.findStep(definition.id))?.stages).toEqual([
			'Submitted',
			'Returned for fix',
			'Resubmitted'
		]);
	});

	it('HOLDS (tested): template steps created without a sort order each land after the steps already there, so the order is the creation order', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.array(fc.option(fc.integer({ min: 0, max: 9 }), { nil: undefined }), { maxLength: 8 }),
				async (sortOrders) => {
					const ctx = createWritePortsContext();
					ctx.store.seed('onboarding_templates', [{ id: TEMPLATE_ID, name: 'New Soldier', organization_id: ORG }]);
					const saved: { sortOrder: number; given: number | undefined }[] = [];
					for (const [index, given] of sortOrders.entries()) {
						const previous = saved.map((item) => item.sortOrder);
						const created = await createOnboardingTemplateStep(ctx, {
							templateId: TEMPLATE_ID,
							name: `Step ${index}`,
							stepType: 'checkbox',
							...(given === undefined ? {} : { sortOrder: given })
						});
						if (given === undefined) {
							expect(created.sortOrder).toBe(previous.length ? Math.max(...previous) + 1 : 0);
							expect(previous).not.toContain(created.sortOrder);
						} else {
							expect(created.sortOrder).toBe(given);
						}
						saved.push({ sortOrder: created.sortOrder, given });
					}
				}
			),
			{ numRuns: 100 }
		);
	});

	it('HOLDS (tested): a step created without a sort order after one at the largest integer takes that integer', async () => {
		const ctx = createWritePortsContext();
		ctx.store.seed('onboarding_templates', [{ id: TEMPLATE_ID, name: 'New Soldier', organization_id: ORG }]);
		const step = { templateId: TEMPLATE_ID, stepType: 'checkbox' as const };
		await createOnboardingTemplateStep(ctx, { ...step, name: 'At the top', sortOrder: 2147483647 });
		const appended = await createOnboardingTemplateStep(ctx, { ...step, name: 'Appended' });
		expect(appended.sortOrder).toBe(2147483647);
	});

	it('HOLDS (tested): packet views list steps created without a sort order in the order they were created', async () => {
		const ctx = createWritePortsContext();
		ctx.store.seed('onboarding_templates', [{ id: TEMPLATE_ID, name: 'New Soldier', organization_id: ORG }]);
		const names = ['Get ID card', 'Issue gear', 'Brief the commander'];
		const created = [];
		for (const name of names) {
			created.push(await createOnboardingTemplateStep(ctx, { templateId: TEMPLATE_ID, name, stepType: 'checkbox' }));
		}
		expect(created.map((item) => item.sortOrder)).toEqual([0, 1, 2]);

		const row = (id: string, name: string, sortOrder: number) => ({
			id,
			onboarding_id: 'packet',
			step_name: name,
			step_type: 'checkbox' as const,
			sort_order: sortOrder,
			completed: false,
			progress_changed_at: '2026-06-01T12:00:00Z'
		});
		const saved = toPacket({
			id: 'packet',
			personnel_id: 'person',
			started_at: '2026-06-01',
			status: 'in_progress',
			template_id: TEMPLATE_ID,
			onboarding_step_progress: [
				row('zz-step', names[2], created[2].sortOrder),
				row('mm-step', names[1], created[1].sortOrder),
				row('aa-step', names[0], created[0].sortOrder)
			]
		} as Parameters<typeof toPacket>[0]);
		expect(saved.steps.map((item) => item.stepName)).toEqual(names);
		expect(finalSteps(saved).map((item) => item.name)).toEqual(names);
	});

	it('HOLDS (tested): packet steps that share a sort order are listed in id order by every view, whatever order they are read in', () => {
		const ids = [
			'00000000-0000-4000-8000-000000000b01',
			'00000000-0000-4000-8000-000000000b02',
			'00000000-0000-4000-8000-000000000b03',
			'00000000-0000-4000-8000-000000000b04'
		];
		const removed = ['00000000-0000-4000-8000-000000000b05', '00000000-0000-4000-8000-000000000b06'];
		const row = (id: string, sortOrder: number, active = true) => ({
			id,
			onboarding_id: 'packet',
			step_name: `Name ${id}`,
			step_type: 'checkbox' as const,
			sort_order: sortOrder,
			completed: false,
			active,
			progress_changed_at: '2026-06-01T12:00:00Z'
		});
		const read = (rows: ReturnType<typeof row>[]) =>
			toPacket({
				id: 'packet',
				personnel_id: 'person',
				started_at: '2026-06-01',
				status: 'in_progress',
				template_id: TEMPLATE_ID,
				onboarding_step_progress: rows
			} as Parameters<typeof toPacket>[0]);
		const rows = [
			row(ids[0], 5),
			row(removed[1], 3, false),
			row(ids[1], 5),
			row(ids[2], 4),
			row(removed[0], 3, false),
			row(ids[3], 5)
		];
		const expected = [ids[2], ids[0], ids[1], ids[3]];
		for (const arrangement of [rows, [...rows].reverse(), [rows[3], rows[1], rows[5], rows[2], rows[0], rows[4]]]) {
			const saved = read(arrangement);
			expect(saved.steps.map((item) => item.id)).toEqual([removed[0], removed[1], ...expected]);
			for (const steps of [saved.steps, [...saved.steps].reverse()]) {
				const view = { ...saved, steps };
				expect(finalSteps(view).map((item) => item.id)).toEqual([...expected, removed[0], removed[1]]);
				expect(activeStepsInOrder(view).map((item) => item.id)).toEqual(expected);
				expect(summarizePacket(view, TODAY).focus?.id).toBe(expected[0]);
			}
		}

		const template: OnboardingTemplate = {
			id: TEMPLATE_ID,
			orgId: ORG,
			name: 'New Soldier',
			description: null,
			createdAt: null,
			isDefault: true
		};
		const column = (id: string): OnboardingTemplateStep => ({
			id,
			templateId: TEMPLATE_ID,
			name: id,
			description: null,
			stepType: 'checkbox',
			trainingTypeId: null,
			stages: null,
			sortOrder: 7
		});
		const columns = [column(ids[1]), column(ids[0]), column(ids[3]), column(ids[2])];
		for (const arrangement of [columns, [...columns].reverse()]) {
			const [grid] = buildPacketMatrix([read(rows)], [template], arrangement, TODAY).grids;
			expect(grid.columns.map((item) => item.id)).toEqual([ids[0], ids[1], ids[2], ids[3]]);
		}
	});

	it('HOLDS (tested): deleting template steps leaves the order of the packet steps unchanged in every view', () => {
		const copy = fc.record({
			templateStepId: fc.uuid(),
			progressId: fc.uuid(),
			sortOrder: fc.integer({ min: 0, max: 1 })
		});
		fc.assert(
			fc.property(
				fc
					.uniqueArray(copy, { selector: (item) => item.progressId, minLength: 2 })
					.filter((copies) => new Set(copies.map((item) => item.templateStepId)).size === copies.length),
				(copies) => {
					const read = (templateSurvives: boolean) => {
						const saved = toPacket({
							id: ONBOARDING_ID,
							personnel_id: 'person',
							started_at: '2026-06-01',
							status: 'in_progress',
							template_id: templateSurvives ? TEMPLATE_ID : null,
							onboarding_step_progress: copies.map((item) => ({
								id: item.progressId,
								onboarding_id: ONBOARDING_ID,
								template_step_id: templateSurvives ? item.templateStepId : null,
								step_name: item.progressId,
								step_type: 'checkbox',
								sort_order: item.sortOrder,
								completed: false,
								active: true,
								progress_changed_at: '2026-06-01T12:00:00Z'
							}))
						} as Parameters<typeof toPacket>[0]);
						return {
							saved: saved.steps.map((item) => item.id),
							active: activeStepsInOrder(saved).map((item) => item.id),
							final: finalSteps(saved).map((item) => item.name),
							focus: summarizePacket(saved, TODAY).focus?.id
						};
					};
					expect(read(false)).toEqual(read(true));
				}
			)
		);
	});
});
