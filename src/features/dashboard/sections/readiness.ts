import { plural } from '$lib/utils/plural';
import { evaluateUpcomingLosses } from '$features/personnel/contracts';
import { getRatingDueStatus } from '$features/rating-scheme/contracts';
import { dashboardTrainingReadiness, type BriefingBand } from '$features/training/contracts';
import { POLICY_ACTION_CATALOG } from '$lib/access/policyEvaluator';
import { formatDayMonth, parseDate } from '$lib/utils/dates';
import type { DashboardInputs } from './dashboardInputs';
import type { ReadinessColumn, ReadinessSource, ReadinessTone } from './dashboardSections';
import { LOSS_LABEL, orgPath } from './needsYouSources';
import { hasOnboardingTemplate } from './setupChecks';

const { criticalTasks, onboarding, ratingScheme, training } = POLICY_ACTION_CATALOG;
const NAMED_LOSSES = 3;

const TONE_BY_BAND = {
	goal: 'good',
	near: 'warning',
	below: 'warning',
	far: 'critical',
	critical: 'critical',
	none: 'good'
} as const satisfies Record<BriefingBand, ReadinessTone>;

function unloadedColumn(
	inputs: DashboardInputs,
	canRead: boolean,
	column: Pick<ReadinessColumn, 'id' | 'title' | 'link'> & { subject: string; placeholder: string }
): ReadinessColumn | null {
	const { summaryState } = inputs.page;
	return canRead && summaryState !== 'ready' ? { ...column, state: summaryState } : null;
}

export const trainingReadiness: ReadinessSource = (inputs, access) => {
	const summary = inputs.page.trainingSummary;
	const column = {
		id: 'training',
		title: 'Training',
		link: { label: 'Training reports', href: `${orgPath(inputs)}/training/reports` }
	};
	const goal = inputs.page.dashboard.data.trainingReadinessGoalPercent;
	if (!summary) {
		return unloadedColumn(inputs, access.can(training.viewRecords), {
			...column,
			subject: 'Training currency',
			placeholder: `0 expired, 0 missing. 0 requirements due soon across 0 Soldiers. Alpha is lowest at 0%. Goal ${goal}%.`
		});
	}

	const { current, missing, expired, dueSoonCount, dueSoonPersonnelCount } = summary;
	const { percent, band, lowest } = dashboardTrainingReadiness(summary, inputs.groups, goal);
	const sentences: string[] = [];
	if (percent === null)
		sentences.push(
			inputs.personnel.length || !access.can(POLICY_ACTION_CATALOG.personnel.viewRoster)
				? 'No applicable requirements.'
				: 'No Soldiers in scope.'
		);
	else if (!expired && !missing) sentences.push('All requirements are current.');
	else
		sentences.push(
			[expired && `${expired} expired`, missing && `${missing} missing`].filter(Boolean).join(' and ') + '.'
		);
	if (dueSoonCount)
		sentences.push(
			`${plural(dueSoonCount, 'requirement')} due soon across ${plural(dueSoonPersonnelCount, 'Soldier')}.`
		);
	if (lowest) sentences.push(`${lowest.name} is lowest at ${lowest.percent}%.`);
	sentences.push(`Goal ${goal}%.`);
	return {
		...column,
		state: 'ready',
		figure: percent === null ? '—' : `${percent}%`,
		figureTone: percent === null ? undefined : TONE_BY_BAND[band],
		suffix: 'of requirements current',
		graphic: {
			kind: 'shares',
			shares: [
				{ label: 'current', count: current, tone: 'good' },
				{ label: 'missing', count: missing, tone: 'critical' },
				{ label: 'expired', count: expired, tone: 'critical' }
			]
		},
		note: sentences.join(' ')
	};
};

export const criticalTasksReadiness: ReadinessSource = (inputs, access) => {
	const summary = inputs.page.ictlSummary;
	const column = {
		id: 'critical-tasks',
		title: 'Critical tasks',
		link: { label: 'Critical tasks', href: `${orgPath(inputs)}/critical-tasks` }
	};
	if (!summary) {
		return unloadedColumn(inputs, access.can(criticalTasks.viewReadiness), {
			...column,
			subject: 'Critical Tasks readiness',
			placeholder: '0 of 0 Soldiers below the 70% threshold; 0 tasks lapse within 60 days.'
		});
	}

	const total = summary.soldiersBelowThresholdTotal;
	const below = summary.soldiersBelowThresholdCount;
	const atRisk = summary.soldiersAtRiskCount;
	const lapsing = `${plural(summary.expiringSoonCount, 'task lapses', 'tasks lapse')} within ${summary.expiringSoonWindowDays} days.`;

	return {
		...column,
		state: 'ready',
		figure: `${summary.overallReadinessPercent}%`,
		suffix: 'ready',
		trend: summary.overallDeltaPercent,
		graphic: {
			kind: 'shares',
			shares: [
				{ label: 'ready', count: total - below - atRisk, tone: 'good' },
				{ label: 'at risk', count: atRisk, tone: 'warning' },
				{ label: `below ${summary.thresholdPercent}%`, count: below, tone: 'critical' }
			]
		},
		note:
			total === 0
				? 'No Soldier has an applicable task yet.'
				: `${below} of ${total} Soldiers below the ${summary.thresholdPercent}% threshold; ${lapsing}`
	};
};

export const evaluationsReadiness: ReadinessSource = (inputs, access) => {
	if (!access.can(ratingScheme.viewEntries)) return null;

	const counts = { overdue: 0, 'due-30': 0, 'due-60': 0, current: 0 };
	const today = parseDate(inputs.today);
	for (const entry of inputs.page.dashboard.data.ratingSchemeEntries) {
		const status = getRatingDueStatus(entry.ratingPeriodEnd, entry.workflowStatus, today);
		if (status !== 'completed') counts[status]++;
	}
	const { overdue } = counts;
	const due30 = counts['due-30'];
	const due60 = counts['due-60'];
	const { current } = counts;
	const due =
		due30 + due60 === 0
			? 'None thru within 60 days.'
			: `${due30}${overdue > 0 ? ' more' : ''} thru in 30 days and ${due60} in 31 to 60.`;

	return {
		id: 'evaluations',
		title: 'Evaluations',
		link: { label: 'Evaluations', href: `${orgPath(inputs)}/evals` },
		state: 'ready',
		figure: String(overdue),
		figureTone: overdue > 0 ? 'critical' : undefined,
		suffix: 'past thru',
		graphic: {
			kind: 'shares',
			shares: [
				{ label: 'past thru', count: overdue, tone: 'critical' },
				{ label: 'thru in 30 days', count: due30, tone: 'warning' },
				{ label: 'thru in 31 to 60 days', count: due60, tone: 'warning' },
				{ label: 'current', count: current, tone: 'good' }
			]
		},
		note: `${due} ${current} current.`
	};
};

export const arrivingAndLeavingReadiness: ReadinessSource = (inputs, access) => {
	const data = inputs.page.dashboard.data;
	const windowDays = data.lossWarningWindowDays;
	const losses = evaluateUpcomingLosses(inputs.personnel, windowDays, inputs.today);
	const seesOnboarding = access.can(onboarding.viewWorkflows) && hasOnboardingTemplate(inputs);

	const named = losses
		.slice(0, NAMED_LOSSES)
		.map((loss) => `${loss.lastName} ${LOSS_LABEL[loss.triggerType]} ${formatDayMonth(loss.targetDate)}`);
	const rest = losses.length - named.length;
	const sentences = [
		losses.length === 0
			? `No one leaves in the next ${windowDays} days.`
			: `${named.join(', ')}${rest > 0 ? ` and ${rest} more` : ''}.`
	];
	if (seesOnboarding) {
		const inScope = new Set(inputs.personnel.map((person) => person.id));
		const arriving = data.activeOnboardings.filter((packet) => inScope.has(packet.personnelId)).length;
		sentences.push(
			arriving === 0 ? 'No one in onboarding.' : `${plural(arriving, 'Soldier', 'Soldiers')} in onboarding.`
		);
	}

	return {
		id: 'arriving-and-leaving',
		title: 'Arriving and leaving',
		link: seesOnboarding
			? { label: 'Onboarding', href: `${orgPath(inputs)}/onboarding` }
			: { label: 'Personnel', href: `${orgPath(inputs)}/personnel` },
		state: 'ready',
		figure: String(losses.length),
		suffix: `leaving in ${windowDays} days`,
		graphic: {
			kind: 'timeline',
			ticks: losses.map((loss) => ({
				id: loss.personId,
				offsetPercent: windowDays === 0 ? 0 : (loss.daysRemaining * 100) / windowDays
			}))
		},
		note: sentences.join(' ')
	};
};
