import { groupFilterMatcher, type GroupTree } from '$features/personnel/contracts';
import { localDateIn } from '$lib/utils/dates';
import type { OnboardingStepProgress, PersonnelOnboarding } from './onboarding.types';
import { getProgress } from './onboardingProgress';
import { calendarDaysBetween, tookLong, typicalDaysToFinish, typicalWindowStart } from './onboardingStatus';

export type HistoryOutcome = 'completed' | 'cancelled';
export type OutcomeFilter = 'all' | HistoryOutcome;

export const HISTORY_ALL = 'all';

export interface HistoryRow {
	packet: PersonnelOnboarding;
	outcome: HistoryOutcome;
	finishedOn: string;
	days: number;
	tookLong: boolean;
	done: number;
	total: number;
}

export interface HistoryOverview {
	finished: number;
	cancelled: number;
	typicalDays: number | null;
}

export interface History {
	rows: HistoryRow[];
	overview: HistoryOverview;
}

export interface HistoryFilters {
	outcome: OutcomeFilter;
	query: string;
	groupId: string;
	templateId: string;
}

export interface HistoryPerson {
	name: string;
	rank: string;
	mos: string;
	groupId: string | null;
}

export interface FinalStep {
	id: string;
	name: string;
	done: boolean;
	removed: boolean;
	stage: string | null;
}

export interface HistoryNote {
	stepName: string;
	userId: string;
	timestamp: string;
	text: string;
}

function finishedAt(packet: PersonnelOnboarding): string {
	return (packet.status === 'cancelled' ? packet.cancelledAt : packet.completedAt) ?? packet.startedAt;
}

function compareSameDay(a: PersonnelOnboarding, b: PersonnelOnboarding): number {
	const outcome = Number(b.status === 'cancelled') - Number(a.status === 'cancelled');
	if (outcome !== 0) return outcome;
	const aTime = a.cancelledAt ? Date.parse(a.cancelledAt) : 0;
	const bTime = b.cancelledAt ? Date.parse(b.cancelledAt) : 0;
	return bTime - aTime;
}

function finishedOn(packet: PersonnelOnboarding, timeZone: string): string {
	const finish = finishedAt(packet);
	return packet.status === 'cancelled' && packet.cancelledAt !== null
		? localDateIn(timeZone, new Date(finish))
		: finish;
}

function isFinished(packet: PersonnelOnboarding): packet is PersonnelOnboarding & { status: HistoryOutcome } {
	return packet.status === 'completed' || packet.status === 'cancelled';
}

export function buildHistory(packets: readonly PersonnelOnboarding[], todayDate: string, timeZone: string): History {
	const typicalDays = typicalDaysToFinish(packets, todayDate);
	const since = typicalWindowStart(todayDate);

	const rows = packets
		.filter(isFinished)
		.map((packet): HistoryRow => {
			const finished = finishedOn(packet, timeZone);
			const days = Math.max(0, calendarDaysBetween(packet.startedAt, finished));
			const { completed, total } = getProgress(packet);
			return {
				packet,
				outcome: packet.status,
				finishedOn: finished,
				days,
				tookLong: tookLong(days, typicalDays),
				done: completed,
				total
			};
		})
		.sort(
			(a, b) =>
				b.finishedOn.localeCompare(a.finishedOn) ||
				compareSameDay(a.packet, b.packet) ||
				a.packet.id.localeCompare(b.packet.id)
		);

	const recent = rows.filter((row) => row.finishedOn >= since && row.finishedOn <= todayDate);
	return {
		rows,
		overview: {
			finished: recent.length,
			cancelled: recent.filter((row) => row.outcome === 'cancelled').length,
			typicalDays
		}
	};
}

export function filterHistoryRows(
	rows: readonly HistoryRow[],
	filters: HistoryFilters,
	personOf: (personnelId: string) => HistoryPerson | undefined,
	tree: GroupTree
): HistoryRow[] {
	const query = filters.query.trim().toLowerCase();
	const inGroup = groupFilterMatcher(tree, filters.groupId);
	return rows.filter((row) => {
		if (filters.outcome !== 'all' && row.outcome !== filters.outcome) return false;
		if (filters.templateId !== HISTORY_ALL && row.packet.templateId !== filters.templateId) return false;
		const person = personOf(row.packet.personnelId);
		if (!inGroup(person?.groupId ?? null)) return false;
		if (!query) return true;
		return [person?.name, person?.rank, person?.mos].some((field) => field?.toLowerCase().includes(query));
	});
}

export function historySubtitleParts({ finished, cancelled, typicalDays }: HistoryOverview): string[] {
	const parts: string[] = [];
	if (finished > 0) parts.push(`${finished} finished in the last 90 days`);
	if (typicalDays !== null) parts.push(`Typically ${Math.round(typicalDays)} days to finish`);
	if (cancelled > 0) parts.push(`${cancelled} cancelled`);
	return parts;
}

function byPacketOrder(a: OnboardingStepProgress, b: OnboardingStepProgress): number {
	return a.sortOrder - b.sortOrder || a.id.localeCompare(b.id);
}

export function finalSteps(packet: PersonnelOnboarding): FinalStep[] {
	const toFinal = (step: OnboardingStepProgress): FinalStep => ({
		id: step.id,
		name: step.stepName,
		done: step.completed,
		removed: !step.active,
		stage: step.stepType === 'paperwork' ? step.currentStage : null
	});
	return [
		...packet.steps.filter((step) => step.active).sort(byPacketOrder),
		...packet.steps.filter((step) => !step.active).sort(byPacketOrder)
	].map(toFinal);
}

export function packetNotes(packet: PersonnelOnboarding): HistoryNote[] {
	return packet.steps
		.flatMap((step) => step.notes.map((note) => ({ stepName: step.stepName, ...note })))
		.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatHistoryDate(date: string, todayDate: string): string {
	const [year, month, day] = date.split('-').map(Number);
	const label = `${day} ${MONTHS[month - 1]}`;
	return year === Number(todayDate.slice(0, 4)) ? label : `${label} ${year}`;
}
