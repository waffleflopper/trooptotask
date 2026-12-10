import type { Personnel, PersonnelRequirementPerson } from '$features/personnel/contracts';
import type {
	TrainingType,
	TrainingRequirementFacts,
	PersonnelTraining,
	TrainingCompletionFacts,
	TrainingStatus
} from '$features/training/training.types';
import { TRAINING_STATUS_COLORS } from '$features/training/training.types';
import { addMonthsClamped, formatDate, parseDate } from '$lib/utils/dates';
import { currencyStatus } from '$lib/domain/currencyStatus';
import { isTrainingApplicable } from './applicability';

export const TRAINING_STATUS_SORT_ORDER: Record<TrainingStatus, number> = {
	expired: 0,
	'warning-orange': 1,
	'warning-yellow': 2,
	'not-completed': 3,
	current: 4,
	'not-required': 5,
	exempt: 6
};

export interface TrainingStatusInfo {
	status: TrainingStatus;
	color: string;
	label: string;
	daysUntilExpiration: number | null;
	expirationDate: string | null;
}

export function neverExpires(type: Pick<TrainingType, 'expirationMonths' | 'expirationDateOnly'>): boolean {
	return !type.expirationDateOnly && type.expirationMonths === null;
}

export function calculateExpirationDate(completionDate: string | null, expirationMonths: number | null): string | null {
	if (expirationMonths === null || !completionDate) return null;
	return formatDate(addMonthsClamped(parseDate(completionDate), expirationMonths));
}

export function trainingExpirationDate(
	completion: Pick<PersonnelTraining, 'completionDate' | 'expirationDate'>,
	type: Pick<TrainingType, 'expirationDateOnly' | 'expirationMonths'>
): string | null {
	return type.expirationDateOnly
		? completion.expirationDate
		: calculateExpirationDate(completion.completionDate, type.expirationMonths);
}

function present(
	status: TrainingStatus,
	label: string,
	daysUntilExpiration: number | null,
	expirationDate: string | null = null
): TrainingStatusInfo {
	return { status, color: TRAINING_STATUS_COLORS[status], label, daysUntilExpiration, expirationDate };
}

export function getTrainingStatus(
	training: Pick<PersonnelTraining, 'completionDate' | 'expirationDate'> | undefined,
	type: TrainingRequirementFacts,
	person: PersonnelRequirementPerson,
	asOf?: string | Date
): TrainingStatusInfo {
	const isRequired = isTrainingApplicable(type, person);

	if (type.canBeExempted && type.exemptPersonnelIds.includes(person.id)) {
		return present('exempt', 'Exempt', null);
	}

	if (!isRequired && !training) {
		return present('not-required', 'N/A', null);
	}

	if (!training) {
		return present('not-completed', 'Not Done', null);
	}

	if (neverExpires(type)) {
		return present('current', 'Current', null);
	}

	if (!isRequired && !training.completionDate) {
		return present('not-required', 'N/A', null);
	}

	const result = currencyStatus(
		{ completionDate: training.completionDate, expirationDate: trainingExpirationDate(training, type) },
		{
			expirationDateOnly: type.expirationDateOnly,
			warnBands: [
				{ id: 'orange', withinDays: type.warningDaysOrange },
				{ id: 'yellow', withinDays: type.warningDaysYellow }
			]
		},
		asOf
	);

	const days = result.daysUntilExpiration;
	switch (result.state) {
		case 'not-recorded':
			return present('not-completed', 'Not Done', null);
		case 'current':
			return present('current', 'Current', days, result.expirationDate);
		case 'expired':
			return present('expired', `Expired ${Math.abs(days ?? 0)}d ago`, days, result.expirationDate);
		case 'expiring':
			return present(
				result.band === 'orange' ? 'warning-orange' : 'warning-yellow',
				`${days}d left`,
				days,
				result.expirationDate
			);
	}
}

/**
 * The one rule for what counts toward readiness: a training type that is not required for the Soldier
 * (optional, excluded, or outside its applies-to list) never counts, whatever its record says. The record
 * itself still shows the real status through getTrainingStatus. Delinquency, stats and the briefing use this.
 */
export function getReadinessStatus(
	training: Pick<PersonnelTraining, 'completionDate' | 'expirationDate'> | undefined,
	type: TrainingRequirementFacts,
	person: PersonnelRequirementPerson,
	asOf?: string | Date
): TrainingStatusInfo {
	const info = getTrainingStatus(training, type, person, asOf);
	if (info.status === 'exempt' || isTrainingApplicable(type, person)) return info;
	return present('not-required', 'N/A', null);
}

export interface DelinquentTraining<T extends TrainingCompletionFacts = PersonnelTraining> {
	person: Personnel;
	type: TrainingType;
	training: T | undefined;
	statusInfo: TrainingStatusInfo;
}

export interface DelinquentOptions {
	groupId?: string;
	includeNotCompleted?: boolean;
	asOf?: string;
}

export function getDelinquentTrainings<T extends TrainingCompletionFacts>(
	personnel: Personnel[],
	types: TrainingType[],
	trainings: T[],
	options: DelinquentOptions = {}
): DelinquentTraining<T>[] {
	const { groupId, includeNotCompleted = true, asOf } = options;

	const trainingMap = new Map<string, T>();
	for (const t of trainings) {
		trainingMap.set(`${t.personnelId}-${t.trainingTypeId}`, t);
	}

	const delinquent: DelinquentTraining<T>[] = [];

	for (const person of personnel) {
		if (groupId && person.groupId !== groupId) continue;

		for (const type of types) {
			const training = trainingMap.get(`${person.id}-${type.id}`);
			const statusInfo = getReadinessStatus(training, type, person, asOf);

			if (
				statusInfo.status === 'expired' ||
				statusInfo.status === 'warning-orange' ||
				statusInfo.status === 'warning-yellow' ||
				(includeNotCompleted && statusInfo.status === 'not-completed')
			) {
				delinquent.push({ person, type, training, statusInfo });
			}
		}
	}

	delinquent.sort((a, b) => {
		const statusDiff =
			TRAINING_STATUS_SORT_ORDER[a.statusInfo.status] - TRAINING_STATUS_SORT_ORDER[b.statusInfo.status];
		if (statusDiff !== 0) return statusDiff;

		const aDays = a.statusInfo.daysUntilExpiration ?? Infinity;
		const bDays = b.statusInfo.daysUntilExpiration ?? Infinity;
		return aDays - bDays;
	});

	return delinquent;
}

export interface TrainingStats {
	current: number;
	warningYellow: number;
	warningOrange: number;
	expired: number;
	notCompleted: number;
	notRequired: number;
	total: number;
}

export function getTrainingStats(
	personnel: Personnel[],
	types: TrainingType[],
	trainings: TrainingCompletionFacts[],
	groupId?: string,
	asOf?: string
): TrainingStats {
	const trainingMap = new Map<string, TrainingCompletionFacts>();
	for (const t of trainings) {
		trainingMap.set(`${t.personnelId}-${t.trainingTypeId}`, t);
	}

	const stats: TrainingStats = {
		current: 0,
		warningYellow: 0,
		warningOrange: 0,
		expired: 0,
		notCompleted: 0,
		notRequired: 0,
		total: 0
	};

	for (const person of personnel) {
		if (groupId && person.groupId !== groupId) continue;

		for (const type of types) {
			const training = trainingMap.get(`${person.id}-${type.id}`);
			const statusInfo = getReadinessStatus(training, type, person, asOf);
			stats.total++;

			switch (statusInfo.status) {
				case 'current':
					stats.current++;
					break;
				case 'warning-yellow':
					stats.warningYellow++;
					break;
				case 'warning-orange':
					stats.warningOrange++;
					break;
				case 'expired':
					stats.expired++;
					break;
				case 'not-completed':
					stats.notCompleted++;
					break;
				case 'not-required':
				case 'exempt':
					stats.notRequired++;
					break;
			}
		}
	}

	return stats;
}
