export interface TrainingType {
	id: string;
	name: string;
	description: string | null;
	expirationMonths: number | null;
	warningDaysYellow: number;
	warningDaysOrange: number;
	appliesToRoles: string[];
	appliesToMos: string[];
	appliesToRanks: string[];
	excludedRoles: string[];
	excludedMos: string[];
	excludedRanks: string[];
	color: string;
	sortOrder: number;
	expirationDateOnly: boolean;
	canBeExempted: boolean;
	exemptPersonnelIds: string[];
	isOptional: boolean;
	archivedAt: string | null;
}

export type TrainingRequirementFacts = Omit<TrainingType, 'description' | 'color' | 'sortOrder' | 'archivedAt'>;

export interface PersonnelTraining {
	id: string;
	personnelId: string;
	trainingTypeId: string;
	completionDate: string | null;
	expirationDate: string | null;
	notes: string | null;
	certificateUrl: string | null;
}

export type TrainingRecordSave = Omit<PersonnelTraining, 'id' | 'certificateUrl'>;

export type TrainingCompletionFacts = Pick<
	PersonnelTraining,
	'personnelId' | 'trainingTypeId' | 'completionDate' | 'expirationDate'
>;

export interface TrainingCompletionHistoryEntry {
	id: string;
	personnelId: string;
	trainingTypeId: string;
	completionDate: string | null;
	expirationDate: string | null;
	notes: string | null;
	certificateUrl: string | null;
	supersededAt: string;
}

export interface TrainingView {
	id: string;
	name: string;
	columnIds: string[];
	createdBy: string;
	createdAt: string;
	updatedAt: string;
}

export type TrainingStatus =
	| 'current'
	| 'warning-yellow'
	| 'warning-orange'
	| 'expired'
	| 'not-completed'
	| 'not-required'
	| 'exempt';

export const TRAINING_STATUS_COLORS: Record<TrainingStatus, string> = {
	current: '#22c55e',
	'warning-yellow': '#eab308',
	'warning-orange': '#f97316',
	expired: '#ef4444',
	'not-completed': '#6b7280',
	'not-required': '#d1d5db',
	exempt: '#9ca3af'
};
