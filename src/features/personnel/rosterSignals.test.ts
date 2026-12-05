import { describe, expect, it } from 'vitest';
import type { Personnel } from './personnel.types';
import type { AttentionInput } from './personnelReadiness.types';
import {
	buildPersonSignalCore,
	NO_SIGNAL_ACCESS,
	projectRosterLosses,
	rosterAttentionCell,
	summarizeRosterSignals,
	type Known,
	type OpenFollowUp,
	type PersonRosterSignals,
	type RosterStatusType,
	type SignalAccess,
	type TodayStatus
} from './rosterSignals';

const AS_OF = '2026-10-23';
const ALL: SignalAccess = {
	availability: true,
	training: true,
	criticalTasks: true,
	evaluations: true,
	followUps: true,
	counseling: true
};
const LEAVE: RosterStatusType = { id: 'leave', name: 'Leave', color: '#16a34a', textColor: '#fff', sortOrder: 1 };

type TrainingItem = Extract<AttentionInput['training'], { ok: true }>['value']['items'][number];
type TaskItem = Extract<AttentionInput['criticalTasks'], { ok: true }>['value']['items'][number];

function training(name: string, status: TrainingItem['status'], days: number | null): TrainingItem {
	return {
		typeId: name,
		name,
		status,
		daysUntilExpiration: days,
		expirationDate: null,
		cycleMonths: 12,
		applicability: { kind: 'all' },
		completion: null
	};
}

function task(name: string, status: TaskItem['status'], days: number | null): TaskItem {
	return { taskId: name, taskCode: name, name, status, daysUntilExpiration: days, expirationDate: null, latest: null };
}

function evaluation(daysUntilThru: number, dueStatus: 'current' | 'due-60' | 'due-30' | 'overdue') {
	return {
		ok: true as const,
		value: {
			entryId: 'eval',
			evalType: 'Annual',
			reportTypeLabel: 'NCOER',
			periodEnd: '2026-12-07',
			daysUntilThru,
			dueStatus,
			phase: { label: 'Drafting' },
			rater: null
		}
	};
}

function core(
	personnelId: string,
	sources: {
		today?: Known<TodayStatus>;
		training?: TrainingItem[];
		tasks?: TaskItem[];
		evaluation?: AttentionInput['evaluation'];
		followUps?: OpenFollowUp[] | null;
		counseling?: string[] | null;
	} = {}
) {
	return buildPersonSignalCore({
		personnelId,
		asOf: AS_OF,
		today: sources.today ?? { kind: 'known', value: { kind: 'present' } },
		training: { ok: true, value: { items: sources.training ?? [] } },
		criticalTasks: { ok: true, value: { items: sources.tasks ?? [] } },
		evaluation: sources.evaluation ?? { ok: true, value: null },
		openFollowUps:
			sources.followUps === null ? { kind: 'withheld' } : { kind: 'known', value: sources.followUps ?? [] },
		counselingDates:
			sources.counseling === null ? { kind: 'withheld' } : { kind: 'known', value: sources.counseling ?? [AS_OF] }
	});
}

function row(signals: ReturnType<typeof core>): PersonRosterSignals {
	return { ...signals, loss: null };
}

function ready(signals: ReturnType<typeof core>) {
	return { kind: 'ready' as const, value: row(signals) };
}

const overdue = (id: string, dueDate: string | null = '2026-10-20'): OpenFollowUp => ({ id, title: id, dueDate });

describe('buildPersonSignalCore', () => {
	const a = core('a', {
		training: [training('CPR/BLS', 'expired', -12), training('HIPAA', 'current', 200)],
		tasks: [task('Airway', 'expiring', 2)],
		followUps: [overdue('f1'), overdue('f2')]
	});
	const b = core('b', { training: [training('SHARP', 'missing', null)] });
	const c = core('c', { evaluation: evaluation(45, 'due-60') });
	const d = core('d');

	it('shows the most urgent item and counts every other issue, follow-ups by their number', () => {
		expect(rosterAttentionCell(ready(a))).toEqual({ kind: 'item', text: 'CPR/BLS expired', more: 3, tone: 'red' });
		expect(rosterAttentionCell(ready(b))).toEqual({ kind: 'item', text: 'SHARP missing', more: 0, tone: 'red' });
		expect(rosterAttentionCell(ready(c))).toEqual({ kind: 'item', text: 'NCOER Annual due', more: 0, tone: 'amber' });
		expect(rosterAttentionCell(ready(d))).toEqual({ kind: 'clear' });
	});

	it('does not count a follow-up due today or with no date as overdue', () => {
		const person = core('p', { followUps: [overdue('today', AS_OF), overdue('undated', null)] });
		expect(rosterAttentionCell(ready(person))).toEqual({ kind: 'clear' });
		expect(person.openFollowUps).toEqual({
			kind: 'known',
			value: { count: 2, first: { id: 'today', title: 'today', dueDate: AS_OF } }
		});
	});

	it('matches Expiring within 30 days at 30 but not 31, and every due evaluation', () => {
		expect(core('p', { training: [training('T', 'expiring', 30)] }).matches.expiring).toBeDefined();
		expect(core('p', { training: [training('T', 'expiring', 31)] }).matches.expiring).toBeUndefined();
		expect(core('p', { evaluation: evaluation(45, 'due-60') }).matches.expiring).toBeDefined();
		const lapsed = core('p', { training: [training('T', 'expired', -1)] });
		expect([lapsed.matches.expired?.item, lapsed.matches.expiring]).toEqual([
			{ kind: 'training', status: 'expired', title: 'T', days: -1 },
			undefined
		]);
	});

	it('marks counseling due only when no counseling falls in the current and previous eleven months', () => {
		const due = (dates: string[]) => core('p', { counseling: dates }).matches.counseling ?? false;
		expect(due(['2025-11-01'])).toBe(false);
		expect(due(['2025-10-31'])).toBe(true);
		expect(due(['2026-10-24'])).toBe(true);
		expect(due(['2025-10-31', '2025-10-31'])).toBe(true);
		expect(due([])).toBe(true);
	});

	it('never shows withheld sources as clear', () => {
		const withheld = buildPersonSignalCore({
			personnelId: 'p',
			asOf: AS_OF,
			today: { kind: 'withheld' },
			training: { ok: false, off: true },
			criticalTasks: { ok: false, off: true },
			evaluation: { ok: false, off: true },
			openFollowUps: { kind: 'withheld' },
			counselingDates: { kind: 'withheld' }
		});
		expect(rosterAttentionCell(ready(withheld))).toEqual({ kind: 'blank' });
		expect(withheld.matches).toEqual({});
		const summary = summarizeRosterSignals({
			rows: [row(withheld)],
			access: NO_SIGNAL_ACCESS,
			lossesEnabled: false,
			statusTypes: []
		});
		expect(summary).toEqual({ people: 1, presence: { kind: 'withheld' }, attention: { kind: 'withheld' }, chips: [] });
	});
});

describe('summarizeRosterSignals presence with withheld statuses', () => {
	it('counts only People whose status was read, so present never exceeds the counted People', () => {
		const summary = summarizeRosterSignals({
			rows: [core('a'), core('b', { today: { kind: 'withheld' } })].map(row),
			access: ALL,
			lossesEnabled: false,
			statusTypes: [LEAVE]
		});
		expect(summary.people).toBe(2);
		expect(summary.presence).toEqual({ kind: 'known', value: { statusRead: 1, present: 1, byStatus: [] } });
	});
});

describe('projectRosterLosses', () => {
	const person = (id: string, ets: string | null, deros: string | null = null): Personnel => ({
		id,
		rank: 'SGT',
		lastName: id,
		firstName: id,
		mos: '68W',
		clinicRole: '',
		ets,
		deros,
		groupId: null,
		groupName: ''
	});
	const project = (people: Personnel[], lossWarningWindowDays: number | null = 30) =>
		projectRosterLosses({
			people,
			asOf: AS_OF,
			lossWarningWindowDays,
			lossesEnabled: true,
			awardTrackingAcknowledgedPersonnelIds: []
		});

	it('matches the 90-day chip from 0 through 90 days, whatever the unit window', () => {
		const losses = project([
			person('today', AS_OF),
			person('day90', '2027-01-21'),
			person('day91', '2027-01-22'),
			person('past', '2026-10-22')
		]);
		expect([...losses].map(([id, loss]) => [id, loss.chip?.daysRemaining ?? null])).toEqual([
			['today', 0],
			['day90', 90]
		]);
	});

	it('shows the badge only inside the unit window, and the chip still applies outside it', () => {
		const losses = project([person('sixty', '2026-12-22')]);
		expect(losses.get('sixty')).toMatchObject({ badge: null, chip: { triggerType: 'ETS', daysRemaining: 60 } });
		expect(project([person('sixty', '2026-12-22')], null).get('sixty')).toMatchObject({ badge: null });
	});
});
