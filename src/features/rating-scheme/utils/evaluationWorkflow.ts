import {
	WORKFLOW_STEPS,
	type EvaluationPhase,
	type RatingSchemeEntry,
	type WorkflowStatus,
	type WorkflowStep
} from '../rating-scheme.types';

export const EVALUATION_PHASE_COUNT = 5;

const STEP_BY_VALUE = new Map(WORKFLOW_STEPS.map((step) => [step.value, step]));

export interface WorkflowRoles {
	intermediateRater: boolean;
	reviewer: boolean;
}

export type WorkflowMoveKind = 'start' | 'complete' | 'stop' | 'reopen' | 'back' | 'review' | 'next';

export interface WorkflowMove {
	kind: WorkflowMoveKind;
	to: WorkflowStatus | null;
}

export function isEvaluationCompleted(workflowStatus: WorkflowStatus | null): boolean {
	return workflowStatus === 'completed';
}

export function parseWorkflowStatus(value: unknown): WorkflowStatus | null {
	if (value === null || value === undefined) return null;
	const step = typeof value === 'string' ? WORKFLOW_STEPS.find((candidate) => candidate.value === value) : undefined;
	if (step) return step.value;
	throw new Error(`Unknown evaluation step: ${String(value)}`);
}

export function workflowStatusLabel(workflowStatus: WorkflowStatus | null): string {
	if (!workflowStatus) return 'Not tracked';
	return STEP_BY_VALUE.get(workflowStatus)?.label ?? workflowStatus;
}

export function evaluationPhase(workflowStatus: WorkflowStatus | null): EvaluationPhase {
	if (!workflowStatus) return { step: 0, label: 'Not tracked' };
	return { step: STEP_BY_VALUE.get(workflowStatus)!.phase, label: workflowStatusLabel(workflowStatus) };
}

const hasNonSpaceName = (name: string | null) => /[^ ]/.test(name ?? '');

const hasRole = (personId: string | null, name: string | null) => personId !== null || hasNonSpaceName(name);

export function workflowRoles(
	entry: Pick<
		RatingSchemeEntry,
		'intermediateRaterPersonId' | 'intermediateRaterName' | 'reviewerPersonId' | 'reviewerName'
	>
): WorkflowRoles {
	return {
		intermediateRater: hasRole(entry.intermediateRaterPersonId, entry.intermediateRaterName),
		reviewer: hasRole(entry.reviewerPersonId, entry.reviewerName)
	};
}

function isPresentStep(step: WorkflowStep, roles: WorkflowRoles): boolean {
	return !step.role || roles[step.role];
}

function presentSteps(roles: WorkflowRoles): WorkflowStep[] {
	return WORKFLOW_STEPS.filter((step) => isPresentStep(step, roles));
}

export function workflowJumpTargets(workflowStatus: WorkflowStatus | null, roles: WorkflowRoles): WorkflowStep[] {
	return presentSteps(roles).filter((step) => step.value !== workflowStatus);
}

export function workflowMoves(workflowStatus: WorkflowStatus | null, roles: WorkflowRoles): WorkflowMove[] {
	if (workflowStatus === null) {
		return [
			{ kind: 'start', to: 'drafting' },
			{ kind: 'complete', to: 'completed' }
		];
	}
	const at = WORKFLOW_STEPS.findIndex((step) => step.value === workflowStatus);
	const walkable = (step: WorkflowStep) => !step.optional && isPresentStep(step, roles);
	const back = WORKFLOW_STEPS.slice(0, at).findLast(walkable);
	const next = WORKFLOW_STEPS.slice(at + 1).find(walkable);
	const moves: WorkflowMove[] = [];
	if (back) moves.push({ kind: 'back', to: back.value });
	if (workflowStatus === 'drafting') {
		moves.push({ kind: 'stop', to: null }, { kind: 'review', to: 'command-review' });
	}
	if (next) moves.push({ kind: 'next', to: next.value });
	if (workflowStatus === 'completed') moves.push({ kind: 'reopen', to: null });
	return moves;
}
