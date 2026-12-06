import { personShortName } from '$lib/domain/personName';
import { toDayNumber } from '$lib/utils/dayNumber';
import type { Personnel } from './personnel.types';

export type LossTriggerType = 'ETS' | 'PCS / DEROS';

export type LossCandidate = Pick<Personnel, 'id' | 'rank' | 'lastName' | 'ets' | 'deros' | 'groupId'>;

export interface UpcomingLossRecord {
	id: string;
	personId: string;
	personName: string;
	rank: string;
	lastName: string;
	triggerType: LossTriggerType;
	targetDate: string;
	daysRemaining: number;
	awardDueSoon: boolean;
	awardTrackingAcknowledged: boolean;
	groupId: string | null;
}

function calendarDaysBetween(from: string, to: string): number {
	return toDayNumber(to) - toDayNumber(from);
}

export function isInLossWindow(date: string | null | undefined, today: string, warningWindowDays: number): boolean {
	if (!date) return false;
	const days = calendarDaysBetween(today, date);
	return days >= 0 && days <= warningWindowDays;
}

export function evaluateUpcomingLosses(
	personnel: readonly LossCandidate[],
	warningWindowDays: number,
	today: string,
	options?: {
		awardTrackingAcknowledgedPersonnelIds?: Iterable<string>;
	}
): UpcomingLossRecord[] {
	const results: UpcomingLossRecord[] = [];
	const acknowledgedPersonnelIds = new Set(options?.awardTrackingAcknowledgedPersonnelIds ?? []);

	for (const person of personnel) {
		const candidates: { triggerType: LossTriggerType; date: string; days: number }[] = [];

		if (person.ets) {
			const days = calendarDaysBetween(today, person.ets);
			if (days >= 0 && days <= warningWindowDays) {
				candidates.push({ triggerType: 'ETS', date: person.ets, days });
			}
		}

		if (person.deros) {
			const days = calendarDaysBetween(today, person.deros);
			if (days >= 0 && days <= warningWindowDays) {
				candidates.push({ triggerType: 'PCS / DEROS', date: person.deros, days });
			}
		}

		if (candidates.length === 0) continue;

		candidates.sort((a, b) => a.days - b.days);
		const nearest = candidates[0];
		const awardTrackingAcknowledged = acknowledgedPersonnelIds.has(person.id);

		results.push({
			id: person.id,
			personId: person.id,
			personName: personShortName(person),
			rank: person.rank,
			lastName: person.lastName,
			triggerType: nearest.triggerType,
			targetDate: nearest.date,
			daysRemaining: nearest.days,
			awardDueSoon: !awardTrackingAcknowledged,
			awardTrackingAcknowledged,
			groupId: person.groupId ?? null
		});
	}

	return results.sort((a, b) => a.daysRemaining - b.daysRemaining);
}
