import { createHash } from 'node:crypto';
import { z } from 'zod';
import { error } from '@sveltejs/kit';
import type {
	OnboardingTemplate,
	OnboardingTemplateStep,
	OnboardingTemplateStepData,
	OnboardingTemplateData
} from '../contracts';
import type { OnboardingTemplateWriteContext } from './onboardingTemplatePorts.server';
import { POLICY_ACTION_CATALOG } from '$lib/access/policyEvaluator';
import { requireFeaturePolicy } from '$lib/access/index.server';
import { fail } from '$lib/errors';
import { STEP_NAME_EXISTS_MESSAGE } from './onboardingPersistenceMapping.server';
import { uuidSchema, issueMessage } from '$lib/utils/inputSchemas';

const templateCreateSchema = z.object({ name: z.string(), description: z.string().nullable().optional() });
const templateUpdateSchema = templateCreateSchema.partial().extend({ id: uuidSchema });
const stepCreateSchema = z.object({
	templateId: uuidSchema,
	name: z.string(),
	description: z.string().nullable().optional(),
	stepType: z.enum(['training', 'paperwork', 'checkbox']),
	trainingTypeId: z.string().nullable().optional(),
	stages: z.array(z.string()).nullable().optional(),
	sortOrder: z.number().int().optional()
});
const LARGEST_SORT_ORDER = 2147483647;
const stepUpdateSchema = stepCreateSchema.omit({ sortOrder: true }).partial().extend({ id: uuidSchema });

const configureAction = POLICY_ACTION_CATALOG.onboarding.configureWorkflows;
const catalogResource = { kind: 'organization' } as const;
type TemplateCreateInput = Record<string, unknown>;
type TemplateUpdateInput = Record<string, unknown> & { id?: unknown };
type StepCreateInput = Record<string, unknown>;
type StepUpdateInput = Record<string, unknown> & { id?: unknown };

export interface ReorderOnboardingTemplateStepsInput {
	templateId: string;
	orderedStepIds: string[];
}

export interface DuplicateOnboardingTemplateInput {
	templateId: string;
	requestId: string;
}

export interface DuplicateOnboardingTemplateResult {
	template: OnboardingTemplate;
	templateSteps: OnboardingTemplateStep[];
}

function parseInput<T>(schema: z.ZodType<T>, input: Record<string, unknown>): T {
	const parsed = schema.safeParse(input);
	if (!parsed.success) throw error(400, issueMessage(parsed.error));
	return parsed.data;
}

export async function createOnboardingTemplate(
	ctx: OnboardingTemplateWriteContext,
	input: TemplateCreateInput
): Promise<OnboardingTemplate> {
	const parsed = normalizeTemplateInput(parseInput(templateCreateSchema, input));
	await requireFeaturePolicy(ctx, configureAction, catalogResource, 'onboarding_template');
	const row = await ctx.onboardingCatalog.createTemplate({
		name: parsed.name,
		description: parsed.description ?? null
	});
	return row;
}

export async function updateOnboardingTemplate(
	ctx: OnboardingTemplateWriteContext,
	input: TemplateUpdateInput
): Promise<OnboardingTemplate> {
	const parsed = normalizeTemplateInput(parseInput(templateUpdateSchema, input));
	const id = parsed.id;
	await requireFeaturePolicy(ctx, configureAction, catalogResource, 'onboarding_template', id);
	await requireTemplate(ctx, id);
	const row = await ctx.onboardingCatalog.updateTemplate(id, parsed);
	return row;
}

export async function deleteOnboardingTemplate(ctx: OnboardingTemplateWriteContext, templateId: string): Promise<void> {
	await requireFeaturePolicy(ctx, configureAction, catalogResource, 'onboarding_template', templateId);
	if (!(await ctx.onboardingCatalog.deleteTemplate(templateId))) return;
}

const setDefaultSchema = z.object({ templateId: uuidSchema.nullable() });

export async function setDefaultOnboardingTemplate(
	ctx: OnboardingTemplateWriteContext,
	input: Record<string, unknown>
): Promise<{ templateId: string | null }> {
	const { templateId } = parseInput(setDefaultSchema, input);
	await requireFeaturePolicy(ctx, configureAction, catalogResource, 'onboarding_template', templateId ?? undefined);
	if (!ctx.auth.isPrivileged) fail(403, 'Only an Organization admin can set the default onboarding template');
	if (templateId) await requireTemplate(ctx, templateId);
	await ctx.onboardingCatalog.setDefaultTemplate(templateId);
	return { templateId };
}

export async function duplicateOnboardingTemplate(
	ctx: OnboardingTemplateWriteContext,
	input: DuplicateOnboardingTemplateInput
): Promise<DuplicateOnboardingTemplateResult> {
	await requireFeaturePolicy(ctx, configureAction, catalogResource, 'onboarding_template', input.templateId);
	const copy = await ctx.onboardingCatalog.duplicateTemplate(input.templateId, input.requestId);
	return { template: copy.template, templateSteps: copy.steps };
}

export async function createOnboardingTemplateStep(
	ctx: OnboardingTemplateWriteContext,
	input: StepCreateInput
): Promise<OnboardingTemplateStep> {
	const parsed = normalizeStepInput(parseInput(stepCreateSchema, input));
	return insertTemplateStep(ctx, parsed);
}

export async function createStarterOnboardingTemplateStep(
	ctx: OnboardingTemplateWriteContext,
	input: StepCreateInput
): Promise<OnboardingTemplateStep> {
	const parsed = normalizeStepInput(parseInput(stepCreateSchema, input));
	return insertTemplateStep(ctx, parsed, deterministicStarterOnboardingStepId(parsed.templateId, parsed.name));
}

async function insertTemplateStep(
	ctx: OnboardingTemplateWriteContext,
	input: Partial<OnboardingTemplateStepData> & Pick<OnboardingTemplateStepData, 'templateId' | 'name' | 'stepType'>,
	id?: string
): Promise<OnboardingTemplateStep> {
	await requireFeaturePolicy(ctx, configureAction, catalogResource, 'onboarding_template_step');
	await requireTemplate(ctx, input.templateId);
	await requireTrainingReference(ctx, input.stepType, input.trainingTypeId);
	if (!id) await requireFreeStepName(ctx, input.templateId, input.name);
	const row = await ctx.onboardingCatalog.createStep({
		...input,
		description: input.description ?? null,
		trainingTypeId: input.trainingTypeId ?? null,
		stages: input.stages ?? null,
		sortOrder: input.sortOrder ?? (await nextStepSortOrder(ctx, input.templateId)),
		...(id ? { id } : {})
	});
	return row;
}

async function nextStepSortOrder(ctx: OnboardingTemplateWriteContext, templateId: string): Promise<number> {
	const steps = await ctx.onboardingCatalog.listSteps(templateId);
	const next = steps.reduce((highest, step) => Math.max(highest, step.sortOrder + 1), 0);
	return Math.min(next, LARGEST_SORT_ORDER);
}

export async function updateOnboardingTemplateStep(
	ctx: OnboardingTemplateWriteContext,
	input: StepUpdateInput
): Promise<OnboardingTemplateStep> {
	let parsed = normalizeStepInput(parseInput(stepUpdateSchema, input));
	const id = parsed.id;
	await requireFeaturePolicy(ctx, configureAction, catalogResource, 'onboarding_template_step', id);
	const current = await ctx.onboardingCatalog.findStep(id);
	if (!current) throw error(404, 'Onboarding template step not found');
	if (parsed.templateId !== undefined) await requireTemplate(ctx, parsed.templateId);
	if (parsed.stepType === undefined && (parsed.trainingTypeId !== undefined || parsed.stages !== undefined)) {
		parsed = parseInput(
			stepUpdateSchema,
			normalizeStepInput({
				...parsed,
				stepType: current.stepType,
				trainingTypeId: parsed.trainingTypeId !== undefined ? parsed.trainingTypeId : current.trainingTypeId,
				stages: parsed.stages !== undefined ? parsed.stages : current.stages
			})
		);
	}
	if (parsed.stepType !== undefined || parsed.trainingTypeId !== undefined) {
		await requireTrainingReference(
			ctx,
			parsed.stepType ?? current.stepType,
			parsed.trainingTypeId !== undefined ? parsed.trainingTypeId : current.trainingTypeId
		);
	}
	const templateId = parsed.templateId ?? current.templateId;
	const name = parsed.name ?? current.name;
	if (templateId !== current.templateId || name !== current.name) await requireFreeStepName(ctx, templateId, name, id);
	const row = await ctx.onboardingCatalog.updateStep(id, parsed);
	return row;
}

export async function deleteOnboardingTemplateStep(ctx: OnboardingTemplateWriteContext, stepId: string): Promise<void> {
	await requireFeaturePolicy(ctx, configureAction, catalogResource, 'onboarding_template_step', stepId);
	const current = await ctx.onboardingCatalog.findStep(stepId);
	if (!current) throw error(404, 'Onboarding template step not found');
	await ctx.onboardingCatalog.deleteStep(stepId);
}

async function requireFreeStepName(
	ctx: OnboardingTemplateWriteContext,
	templateId: string,
	name: string,
	exceptStepId?: string
): Promise<void> {
	const existing = await ctx.onboardingCatalog.findStepByTemplateAndName(templateId, name);
	if (existing && existing.id !== exceptStepId) fail(409, STEP_NAME_EXISTS_MESSAGE);
}

async function requireTemplate(ctx: OnboardingTemplateWriteContext, templateId: string) {
	const template = await ctx.onboardingCatalog.findTemplate(templateId);
	if (!template) throw error(404, 'Onboarding template not found');
	return template;
}

async function requireTrainingReference(
	ctx: OnboardingTemplateWriteContext,
	stepType: unknown,
	trainingTypeId: unknown
): Promise<void> {
	if (stepType !== 'training') return;
	if (typeof trainingTypeId !== 'string' || !trainingTypeId) throw error(400, 'Training steps require a Training Type');
	if (!ctx.trainingOnboardingReferences) throw new Error('Training Onboarding references port is required');
	const trainingTypes = await ctx.trainingOnboardingReferences.listTypes(ctx.auth);
	if (!trainingTypes.some((type) => type.id === trainingTypeId))
		throw error(400, 'Training Type is not available for this organization');
}

export async function reorderOnboardingTemplateSteps(
	ctx: OnboardingTemplateWriteContext,
	input: ReorderOnboardingTemplateStepsInput
): Promise<OnboardingTemplateStep[]> {
	await requireFeaturePolicy(ctx, configureAction, catalogResource, 'onboarding_template_step');
	const template = await requireTemplate(ctx, input.templateId);
	const steps = await ctx.onboardingCatalog.reorderSteps(input.templateId, input.orderedStepIds);
	if (input.orderedStepIds.length === 0) return steps;
	await ctx.audit.log({
		action: 'onboarding_template_step.reordered',
		resourceType: 'onboarding_template',
		resourceId: input.templateId,
		record: template.name,
		details: { count: input.orderedStepIds.length }
	});
	return steps;
}

function normalizeTemplateInput<T extends Partial<OnboardingTemplateData> & { id?: string }>(input: T): T {
	return {
		...input,
		...(input.id === undefined || input.name !== undefined
			? { name: normalizeRequiredString(input.name, 'Template name is required') }
			: {}),
		...(input.description !== undefined ? { description: normalizeNullableString(input.description) } : {})
	};
}
function normalizeStepInput<T extends Partial<OnboardingTemplateStepData> & { id?: string }>(input: T): T {
	const output = {
		...input,
		...(input.id === undefined || input.name !== undefined
			? { name: normalizeRequiredString(input.name, 'Step name is required') }
			: {}),
		...(input.description !== undefined ? { description: normalizeNullableString(input.description) } : {})
	};
	if (input.stepType === undefined) return output;
	if (input.stepType === 'training') {
		const trainingTypeId = normalizeNullableString(input.trainingTypeId);
		if (!trainingTypeId) throw error(400, 'Training steps require a Training Type');
		return { ...output, trainingTypeId, stages: null };
	}
	return {
		...output,
		trainingTypeId: null,
		stages: input.stepType === 'paperwork' ? normalizeStages(input.stages) : null
	};
}

function normalizeRequiredString(value: unknown, message: string): string {
	if (typeof value !== 'string') {
		throw error(400, message);
	}
	const trimmed = value.trim();
	if (!trimmed) {
		throw error(400, message);
	}
	return trimmed;
}

function normalizeNullableString(value: unknown): string | null {
	if (typeof value !== 'string') {
		return null;
	}
	const trimmed = value.trim();
	return trimmed || null;
}

function normalizeStages(value: unknown): string[] | null {
	if (!Array.isArray(value)) {
		return null;
	}
	const stages = value
		.filter((stage): stage is string => typeof stage === 'string')
		.map((stage) => stage.trim())
		.filter(Boolean);
	const repeated = stages.find((stage, index) => stages.indexOf(stage) !== index);
	if (repeated !== undefined) throw error(400, `Paperwork stage "${repeated}" is listed more than once`);
	return stages.length > 0 ? stages : null;
}

function deterministicStarterOnboardingStepId(templateId: string, stepName: string): string {
	const hex = createHash('sha256')
		.update(`trooptotask:starter-onboarding-step:${templateId}:${stepName}`)
		.digest('hex')
		.slice(0, 32)
		.split('');
	hex[12] = '5';
	hex[16] = ((Number.parseInt(hex[16] ?? '0', 16) & 0x3) | 0x8).toString(16);
	const value = hex.join('');
	return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}
