import type { Personnel } from '$features/personnel/contracts';

export const ICT_VALIDATION_METHODS = [
	'Lecture',
	'Demonstration',
	'Practical Exercise',
	'Simulation',
	'Case Study',
	'Discussion',
	'Problem-Based Learning',
	'Role-Playing',
	'Other'
] as const;

export type IctValidationMethod = (typeof ICT_VALIDATION_METHODS)[number];

export interface IctTask {
	id: string;
	taskCode: string;
	title: string;
	description: string | null;
	category?: string | null;
	mos: string[];
	expirationMonths: number | null;
	sortOrder: number;
	archivedAt: string | null;
	createdAt: string;
}

export const ICT_TASK_ORDER_MAX_CHANGES = 1000;
const POSTGRES_INTEGER_MAX = 2147483647;
export const ICT_TASK_SORT_ORDER_MAX = POSTGRES_INTEGER_MAX;

export interface IctTaskOrderChange {
	id: string;
	expectedSortOrder: number;
	sortOrder: number;
}

export interface PersonnelIctCompletion {
	id: string;
	personnelId: string;
	ictTaskId: string;
	completedAt: string;
	validationMethod: IctValidationMethod;
	validatedBy: string | null;
	notes: string | null;
	loggedBy: string | null;
	createdAt: string;
}

export interface CriticalTasksSettings {
	defaultExpirationMonths: number;
	expiringSoonWarningDays: number;
}

export interface CriticalTasksSettingsInput {
	defaultExpirationMonths?: number | null;
	expiringSoonWarningDays?: number | null;
}

export type IctStatus = 'current' | 'expiring-soon' | 'expired' | 'not-recorded';

export interface IctStatusInfo {
	status: IctStatus;
	expirationDate: string | null;
	daysUntilExpiration: number | null;
}

export interface CriticalTasksPersonnelHistoryRow {
	completion: PersonnelIctCompletion;
	task: IctTask | null;
	taskCode: string;
	taskTitle: string;
	taskArchivedAt: string | null;
}

export interface CriticalTasksPersonnelHistoryData {
	personnel: Personnel;
	rows: CriticalTasksPersonnelHistoryRow[];
}
