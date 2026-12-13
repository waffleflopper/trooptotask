import type { createInMemoryDataStore } from '$lib/server/adapters/test-support/inMemoryRows';
type OnboardingMemoryStore = Pick<
	ReturnType<typeof createInMemoryDataStore>,
	'findOne' | 'findMany' | 'insert' | 'update' | 'delete'
>;
import type { OnboardingCatalogPersistence, OnboardingWorkflowPersistence } from '../contracts';
import {
	toTemplate,
	toStep,
	toPacket,
	templatePatch,
	stepPatch,
	type TemplateRow,
	type StepRow,
	type PacketRow,
	type ProgressRow
} from './onboardingPersistenceMapping.server';

const STORES_ROWS_ONLY = 'The in-memory Onboarding store keeps rows only.';

export function createInMemoryOnboardingCatalogPersistence(
	store: OnboardingMemoryStore,
	orgId: string
): OnboardingCatalogPersistence {
	return {
		async listTemplates() {
			return (
				await store.findMany<TemplateRow>('onboarding_templates', orgId, undefined, {
					orderBy: [
						{ column: 'name', ascending: true },
						{ column: 'id', ascending: true }
					]
				})
			).map(toTemplate);
		},
		async listSteps(templateId) {
			return (
				await store.findMany<StepRow>(
					'onboarding_template_steps',
					orgId,
					templateId ? { template_id: templateId } : undefined,
					{
						orderBy: [
							{ column: 'sort_order', ascending: true },
							{ column: 'id', ascending: true }
						]
					}
				)
			).map(toStep);
		},
		async findTemplate(id) {
			const row = await store.findOne<TemplateRow>('onboarding_templates', orgId, { id });
			return row ? toTemplate(row) : null;
		},
		async findTemplateByName(name) {
			const row = await store.findOne<TemplateRow>('onboarding_templates', orgId, { name });
			return row ? toTemplate(row) : null;
		},
		async findStep(id) {
			const row = await store.findOne<StepRow>('onboarding_template_steps', orgId, { id });
			return row ? toStep(row) : null;
		},
		async findStepByTemplateAndName(templateId, name) {
			const row = await store.findOne<StepRow>('onboarding_template_steps', orgId, { template_id: templateId, name });
			return row ? toStep(row) : null;
		},
		async hasAnyTemplate() {
			return (await store.findMany('onboarding_templates', orgId, {}, { select: 'id', limit: 1 })).length > 0;
		},
		async createTemplate(data) {
			return toTemplate(
				await store.insert<TemplateRow>('onboarding_templates', orgId, { ...templatePatch(data), is_default: false })
			);
		},
		async setDefaultTemplate() {
			throw new Error(`${STORES_ROWS_ONLY} Stub setDefaultTemplate in the test, Postgres keeps one default.`);
		},
		async updateTemplate(id, data) {
			return toTemplate(await store.update<TemplateRow>('onboarding_templates', orgId, id, templatePatch(data)));
		},
		async duplicateTemplate() {
			throw new Error(`${STORES_ROWS_ONLY} Stub duplicateTemplate in the test, Postgres copies the template.`);
		},
		async deleteTemplate() {
			throw new Error(`${STORES_ROWS_ONLY} Stub deleteTemplate in the test, Postgres removes its steps.`);
		},
		async createStep(data) {
			return toStep(
				await store.insert<StepRow>('onboarding_template_steps', orgId, {
					...stepPatch(data),
					...(data.id ? { id: data.id } : {})
				})
			);
		},
		async updateStep(id, data) {
			return toStep(await store.update<StepRow>('onboarding_template_steps', orgId, id, stepPatch(data)));
		},
		deleteStep(id) {
			return store.delete('onboarding_template_steps', orgId, id);
		},
		async reorderSteps() {
			throw new Error(`${STORES_ROWS_ONLY} Stub reorderSteps in the test, Postgres numbers the steps.`);
		}
	};
}
export function createInMemoryOnboardingWorkflowPersistence(
	store: OnboardingMemoryStore,
	orgId: string
): OnboardingWorkflowPersistence {
	function saveProgress(stepId: string, patch: Pick<ProgressRow, 'completed'> & Partial<ProgressRow>) {
		return store.update<ProgressRow>('onboarding_step_progress', orgId, stepId, patch);
	}
	return {
		async listPackets(mode) {
			return (
				await store.findMany<PacketRow>(
					'personnel_onboardings',
					orgId,
					mode === 'active' ? { status: 'in_progress' } : undefined,
					{
						select: '*, onboarding_step_progress(*)',
						...(mode === 'history' ? { inFilters: { status: ['completed', 'cancelled'] } } : {}),
						orderBy: [{ column: 'id', ascending: true }]
					}
				)
			).map(toPacket);
		},
		async listCompletionsSince(since) {
			return (await store.findMany<PacketRow>('personnel_onboardings', orgId, { status: 'completed' }))
				.filter((row): row is PacketRow & { completed_at: string } => !!row.completed_at && row.completed_at >= since)
				.map((row) => ({ startedAt: row.started_at, completedAt: row.completed_at }));
		},
		async listSavedActivePackets() {
			return this.listPackets('active');
		},
		async listActivePacketPersonnelIds(personnelIds) {
			const wanted = personnelIds && new Set(personnelIds);
			const active = (await this.listSavedActivePackets()).map((packet) => packet.personnelId);
			return [...new Set(active.filter((personnelId) => !wanted || wanted.has(personnelId)))];
		},
		async findPacketReference(id) {
			const row = await store.findOne<PacketRow>('personnel_onboardings', orgId, { id });
			return row
				? { id: row.id, personnelId: row.personnel_id, status: row.status, templateId: row.template_id ?? null }
				: null;
		},
		async findStepReference(id) {
			const row = await store.findOne<ProgressRow>('onboarding_step_progress', orgId, { id });
			return row
				? {
						id: row.id,
						onboardingId: row.onboarding_id,
						stepName: row.step_name,
						stepType: row.step_type,
						stages: row.stages ?? null,
						completed: row.completed,
						currentStage: row.current_stage ?? null,
						active: row.active ?? true
					}
				: null;
		},
		async findLatestPacketForPersonnel(personnelId) {
			const rows = await store.findMany<PacketRow>(
				'personnel_onboardings',
				orgId,
				{ personnel_id: personnelId },
				{
					select: '*, onboarding_step_progress(*)',
					orderBy: [
						{ column: 'started_at', ascending: false },
						{ column: 'id', ascending: false }
					]
				}
			);
			const latest = rows.find((row) => row.status !== 'cancelled');
			return latest ? toPacket(latest) : null;
		},
		async saveCheckboxCompletion(stepId, completed) {
			const row = await saveProgress(stepId, { completed });
			return {
				id: row.id,
				onboardingId: row.onboarding_id,
				stepName: row.step_name,
				stepType: row.step_type,
				completed: row.completed,
				currentStage: row.current_stage ?? null,
				progressChangedAt: row.progress_changed_at
			};
		},
		async savePaperworkProgress(stepId, currentStage, completed) {
			const row = await saveProgress(stepId, { current_stage: currentStage, completed });
			return {
				id: row.id,
				onboardingId: row.onboarding_id,
				stepName: row.step_name,
				stepType: row.step_type,
				completed: row.completed,
				currentStage: row.current_stage ?? null,
				progressChangedAt: row.progress_changed_at
			};
		},
		async countActivePacketsByTemplate() {
			const [templates, packets] = await Promise.all([
				store.findMany<{ id: string }>('onboarding_templates', orgId),
				store.findMany<{ template_id: string | null }>('personnel_onboardings', orgId, { status: 'in_progress' })
			]);
			return Object.fromEntries(
				templates.map((template) => [
					template.id,
					packets.filter((packet) => packet.template_id === template.id).length
				])
			);
		}
	};
}
