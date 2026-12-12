import { describe, it, expect } from 'vitest';
import { onboardingProvider } from './test-support/onboardingProvider.server';
import { createSupabaseOnboardingCatalogPersistence } from './onboardingCatalogPersistence.server';
import { createSupabaseOnboardingWorkflowPersistence } from './onboardingWorkflowPersistence.server';
import { createWritePortsContext } from './onboardingPersistence.test-support.server';
import { advanceStage, toggleCheckbox } from './onboardingStepProgress.server';
const ORG = 'org-a';
const TIME = '2026-10-07T12:00:00.123456Z';
function ports(initial: Parameters<typeof onboardingProvider>[0]) {
	const provider = onboardingProvider(initial);
	return {
		...provider,
		catalog: createSupabaseOnboardingCatalogPersistence(provider.client, ORG),
		workflow: createSupabaseOnboardingWorkflowPersistence(provider.client, ORG)
	};
}
const template = {
	id: 'template',
	organization_id: ORG,
	name: 'Arrival',
	description: null,
	created_at: null,
	is_default: false
};
const step = {
	id: 'step',
	organization_id: ORG,
	template_id: 'template',
	name: 'Paperwork',
	description: null,
	step_type: 'paperwork',
	training_type_id: null,
	stages: ['Issued', 'Filed'],
	sort_order: 0,
	created_at: TIME
};
const packet = {
	id: 'packet',
	organization_id: ORG,
	personnel_id: 'person',
	started_at: '2026-03-01',
	completed_at: null,
	cancelled_at: null,
	status: 'in_progress',
	template_id: null,
	created_at: TIME
};
const progress = {
	id: 'progress',
	organization_id: ORG,
	onboarding_id: 'packet',
	step_name: 'Paperwork',
	step_type: 'paperwork',
	sort_order: 0,
	completed: false,
	notes: [{ text: 'Legacy', timestamp: '2026-03-01' }],
	updated_at: TIME
};
describe('ordinary Onboarding persistence', () => {
	it('reads stored notes that are not a list as no notes, and surfaces a provider denial as its message', async () => {
		const { catalog, workflow, state } = ports({
			onboarding_template_steps: [step],
			personnel_onboardings: [packet],
			onboarding_step_progress: [{ ...progress, notes: { legacy: true }, active: false }]
		});
		expect((await workflow.listPackets('active'))[0].steps[0]).toMatchObject({ notes: [], active: false });
		state.failure = () => ({ code: '42501', message: 'Provider denied', status: 403 });
		await expect(catalog.findStep('step')).rejects.toEqual(new Error('Provider denied'));
		await expect(workflow.findStepReference('progress')).rejects.toEqual(new Error('Provider denied'));
	});
	it('retains 1001 exact scoped identities through physical page drift in every ordinary collection', async () => {
		const ids = Array.from({ length: 1001 }, (_, i) => `id-${String(i).padStart(4, '0')}`);
		const { catalog, workflow, state } = ports({
			onboarding_templates: [
				...ids.map((id) => ({ ...template, id })),
				{ ...template, id: 'foreign', organization_id: 'org-b' }
			],
			onboarding_template_steps: ids.map((id) => ({ ...step, id })),
			personnel_onboardings: ids.map((id) => ({ ...packet, id })),
			onboarding_step_progress: ids.map((id) => ({ ...progress, id, onboarding_id: 'packet', active: true }))
		});
		state.unstablePages = true;
		expect((await catalog.listTemplates()).map((row) => row.id)).toEqual(ids);
		expect((await catalog.listSteps('template')).map((row) => row.id)).toEqual(ids);
		expect((await workflow.listPackets('active')).map((row) => row.id)).toEqual(ids);
		expect((await workflow.listSavedActivePackets()).map((row) => row.id)).toEqual(ids);
		expect(await workflow.listActivePacketPersonnelIds()).toEqual(['person']);
	});
	it('rejects the complete read on a later page and preserves PGRST116 null and empty/null reads', async () => {
		const { catalog, workflow, state } = ports({
			onboarding_templates: Array.from({ length: 1001 }, (_, i) => ({ ...template, id: `${i}` })),
			personnel_onboardings: Array.from({ length: 1001 }, (_, i) => ({ ...packet, id: `${i}` }))
		});
		state.failure = (req) =>
			req.offset === 1000 ? { code: 'XX000', message: 'Later page rejected', status: 500 } : null;
		await expect(catalog.listTemplates()).rejects.toThrow('Later page rejected');
		await expect(workflow.listSavedActivePackets()).rejects.toThrow('Later page rejected');
		state.failure = null;
		expect(await catalog.findStep('missing')).toBeNull();
		expect(await workflow.findPacketReference('missing')).toBeNull();
		state.nullData = true;
		expect(await catalog.listSteps()).toEqual([]);
		expect(await workflow.listPackets('history')).toEqual([]);
	});
	it('turns a duplicate step name into a public 409 without saving, and leaves other write errors alone', async () => {
		const { catalog, state } = ports({ onboarding_templates: [template], onboarding_template_steps: [step] });
		const constraint = 'onboarding_template_steps_template_name_unique';
		state.failure = (req) =>
			req.method === 'POST' || req.method === 'PATCH'
				? { code: '23505', message: `duplicate key value violates unique constraint "${constraint}"`, status: 409 }
				: null;
		const conflict = { status: 409, message: 'This Onboarding template already has a step with that name.' };
		const data = {
			templateId: 'template',
			name: step.name,
			description: null,
			stepType: 'checkbox' as const,
			trainingTypeId: null,
			stages: null,
			sortOrder: 1
		};
		await expect(catalog.createStep(data)).rejects.toMatchObject(conflict);
		await expect(catalog.updateStep(step.id, { name: step.name })).rejects.toMatchObject(conflict);
		state.failure = () => ({
			code: '23505',
			message: 'duplicate key value violates unique constraint "other"',
			status: 409
		});
		await expect(catalog.createStep(data)).rejects.not.toMatchObject({ status: 409 });
		expect(state.rows.onboarding_template_steps).toEqual([step]);
	});
	it('turns a duplicate template name into a public 409 without saving', async () => {
		const { catalog, state } = ports({ onboarding_templates: [template] });
		state.failure = (req) =>
			req.method === 'POST' || req.method === 'PATCH'
				? {
						code: '23505',
						message: 'duplicate key value violates unique constraint "onboarding_templates_org_name_unique"',
						status: 409
					}
				: null;
		const conflict = { status: 409, message: 'An Onboarding template with that name already exists.' };
		await expect(catalog.createTemplate({ name: template.name, description: null })).rejects.toMatchObject(conflict);
		await expect(catalog.updateTemplate(template.id, { name: template.name })).rejects.toMatchObject(conflict);
		expect(state.rows.onboarding_templates).toEqual([template]);
	});

	it.each(['completed', 'cancelled'])('answers a %s close that wins after the preflight as a 409', async (status) => {
		const { workflow, state } = ports({
			personnel_onboardings: [packet],
			onboarding_step_progress: [
				{ ...progress, id: 'tick', step_type: 'checkbox', active: true },
				{ ...progress, id: 'stage', stages: ['Issued', 'Filed'], active: true }
			]
		});
		const ctx = { ...createWritePortsContext(), onboardingWorkflow: workflow };
		const refusal = `This onboarding is ${status}, so its step progress can no longer change`;
		state.failure = (req) => (req.method === 'PATCH' ? { code: '55000', message: refusal, status: 500 } : null);
		const conflict = { status: 409, message: refusal };
		await expect(toggleCheckbox(ctx, { stepId: 'tick', completed: true })).rejects.toMatchObject(conflict);
		await expect(advanceStage(ctx, { stepId: 'stage', stageName: 'Issued' })).rejects.toMatchObject(conflict);
		expect(state.requests.filter((req) => req.method === 'PATCH')).toHaveLength(2);
	});

	it.each([
		{ code: '55000', message: 'Calendar roster is busy' },
		{ code: '55000', message: 'This onboarding is being archived' },
		{ code: '23514', message: 'This onboarding is cancelled, so its step progress can no longer change' }
	])('keeps the progress error $code "$message" a server fault', async ({ code, message }) => {
		const { workflow, state } = ports({ onboarding_step_progress: [progress] });
		state.failure = (req) => (req.method === 'PATCH' ? { code, message, status: 500 } : null);
		const failure = await workflow.saveCheckboxCompletion(progress.id, true).catch((error: unknown) => error);
		expect(failure).toMatchObject({ message });
		expect(failure).not.toHaveProperty('status');
	});
});
