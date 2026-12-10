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
import { isStepStalled, summarizePacket, type Today } from '$features/onboarding/onboardingStatus';
import { describeTemplateSync, syncTemplatePackets } from '$features/onboarding/templateSync';
import {
	cancelOnboarding,
	completeOnboarding,
	reopenOnboarding,
	startOnboardingBatch
} from '$features/onboarding/server/onboardingLifecycle.server';
import { advanceStage, toggleCheckbox } from '$features/onboarding/server/onboardingStepProgress.server';
import { createOnboardingTemplateStep } from '$features/onboarding/server/onboardingTemplateOperations.server';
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
				const ordered = [...open].sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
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

	describe('counterexamples', () => {
		it('a completed or cancelled packet still accepts checkbox and paperwork progress changes', async () => {
			for (const status of ['completed', 'cancelled'] as const) {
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
				seedProgressStep(ctx, 'checkbox', null);
				await expect(toggleCheckbox(ctx, { stepId: 'step-1', completed: true }), status).resolves.toMatchObject({
					completed: true
				});
			}
			const ctx = createWritePortsContext();
			ctx.store.seed('personnel_onboardings', [
				{
					id: ONBOARDING_ID,
					personnel_id: PEOPLE[0],
					template_id: TEMPLATE_ID,
					status: 'completed',
					started_at: '2026-06-01',
					completed_at: '2026-06-10',
					cancelled_at: null,
					organization_id: ORG
				}
			]);
			seedProgressStep(ctx, 'paperwork', STAGES);
			await expect(advanceStage(ctx, { stepId: 'step-1', stageName: 'approved' })).resolves.toMatchObject({
				completed: true
			});
		});

		it('a paperwork step whose stages repeat a name completes when the first occurrence is chosen', async () => {
			const ctx = createWritePortsContext();
			ctx.store.seed('onboarding_templates', [{ id: TEMPLATE_ID, name: 'New Soldier', organization_id: ORG }]);
			const definition = await createOnboardingTemplateStep(ctx, {
				templateId: TEMPLATE_ID,
				name: 'Security clearance',
				stepType: 'paperwork',
				stages: ['Submitted', 'Returned for fix', 'Submitted']
			});
			expect(definition.stages).toEqual(['Submitted', 'Returned for fix', 'Submitted']);

			seedProgressStep(ctx, 'paperwork', definition.stages);
			const result = await advanceStage(ctx, { stepId: 'step-1', stageName: 'Submitted' });
			expect(result).toMatchObject({ currentStage: 'Submitted', completed: true });
		});

		it('template steps created without a sort order all land on 0, and packet views then order them differently', async () => {
			const ctx = createWritePortsContext();
			ctx.store.seed('onboarding_templates', [{ id: TEMPLATE_ID, name: 'New Soldier', organization_id: ORG }]);
			const first = await createOnboardingTemplateStep(ctx, {
				templateId: TEMPLATE_ID,
				name: 'Get ID card',
				stepType: 'checkbox'
			});
			const second = await createOnboardingTemplateStep(ctx, {
				templateId: TEMPLATE_ID,
				name: 'Issue gear',
				stepType: 'checkbox'
			});
			expect([first.sortOrder, second.sortOrder]).toEqual([0, 0]);

			const row = (id: string, name: string) => ({
				id,
				onboarding_id: 'packet',
				step_name: name,
				step_type: 'checkbox' as const,
				sort_order: 0,
				completed: false,
				progress_changed_at: '2026-06-01T12:00:00Z'
			});
			const saved = toPacket({
				id: 'packet',
				personnel_id: 'person',
				started_at: '2026-06-01',
				status: 'in_progress',
				template_id: TEMPLATE_ID,
				onboarding_step_progress: [row('zz-step', 'Issue gear'), row('aa-step', 'Get ID card')]
			} as Parameters<typeof toPacket>[0]);
			expect(saved.steps.map((item) => item.stepName)).toEqual(['Issue gear', 'Get ID card']);
			expect(finalSteps(saved).map((item) => item.name)).toEqual(['Get ID card', 'Issue gear']);
		});
	});
});
