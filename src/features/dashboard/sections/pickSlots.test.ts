import { describe, expect, it } from 'vitest';
import type { StaffingPicker, TaskingPick } from '$features/calendar';
import { planPickSlots, type PickSwap } from './pickSlots';

const GRADERS = 'Provide 3 lane graders (E-6+)';

function pick(personnelId: string, lastName: string): TaskingPick {
	return {
		personnelId,
		rank: 'SFC',
		firstName: 'Dana',
		lastName,
		groupId: 'g-hq',
		mos: '68W',
		clinicRole: '',
		archived: false,
		selectedAt: '2026-10-19T00:00:00Z',
		reviewSince: null
	};
}

const candidate = (personnelId: string, lastName: string, rank = 'SSG') => ({
	personnelId,
	rank,
	firstName: 'Lee',
	lastName,
	groupId: 'g-alpha',
	mos: '68W',
	clinicRole: ''
});

const leave = {
	kind: 'conflict' as const,
	availability: [
		{
			kind: 'availability' as const,
			label: 'Leave',
			startsOn: '2026-10-20',
			endsOn: '2026-10-30',
			isConflict: true,
			overlapDays: 4,
			executionDays: 5
		}
	]
};

function picker(overrides: Partial<StaffingPicker> = {}): StaffingPicker {
	return {
		tasking: {
			requirement: { count: 3, qualifications: 'E-6 or above' },
			execution: { startsOn: '2026-10-19', endsOn: '2026-10-23', reportTime: '06:30' }
		},
		staffing: { revision: 4, picked: 1, needsReview: 0, outsideScope: 0, picks: [pick('p-novak', 'Novak')] },
		candidates: [
			candidate('p-novak', 'Novak', 'SFC'),
			candidate('p-okafor', 'Okafor', 'SGT'),
			candidate('p-moreno', 'Moreno'),
			candidate('p-hale', 'Hale'),
			candidate('p-ames', 'Ames'),
			candidate('p-able', 'Able', 'SPC')
		],
		advisories: { kind: 'loaded', byPerson: {} },
		states: {
			'p-novak': { kind: 'clear' },
			'p-okafor': leave,
			'p-moreno': { kind: 'clear' },
			'p-hale': { kind: 'clear' },
			'p-ames': { kind: 'committed_elsewhere', commitments: [{ kind: 'committed_elsewhere' }] },
			'p-able': { kind: 'clear' }
		},
		...overrides
	};
}

describe('planPickSlots', () => {
	it('keeps the people already picked and fills each open slot with the next person free all week at E-6 or above', () => {
		const plan = planPickSlots(picker(), GRADERS, null, new Map());

		expect(plan.slots.map(({ label, personnelId }) => [label, personnelId])).toEqual([
			['Selected', 'p-novak'],
			['Grader 2', 'p-hale'],
			['Grader 3', 'p-moreno']
		]);
		expect(plan.selection).toEqual(['p-novak', 'p-hale', 'p-moreno']);
		expect(plan.changed).toBe(2);
	});

	it('opens the conflicting person’s slot for a replacement and keeps every other pick', () => {
		const swap: PickSwap = {
			personnelId: 'p-okafor',
			personLabel: 'SGT Okafor',
			statusLabel: 'Leave',
			startsOn: '2026-10-20'
		};
		const staffing = {
			revision: 4,
			picked: 3,
			needsReview: 0,
			outsideScope: 0,
			picks: [pick('p-novak', 'Novak'), pick('p-okafor', 'Okafor'), pick('p-moreno', 'Moreno')]
		};

		const plan = planPickSlots(picker({ staffing }), GRADERS, swap, new Map());

		expect(
			plan.slots.map(({ label, saved, personnelId, swap: marked }) => [label, saved, personnelId, marked])
		).toEqual([
			['Selected', 'p-novak', 'p-novak', false],
			['Selected', 'p-moreno', 'p-moreno', false],
			['Grader 3', 'p-okafor', 'p-hale', true]
		]);
		expect(plan.selection).toEqual(['p-novak', 'p-moreno', 'p-hale']);
		expect(plan.changed).toBe(1);
	});

	it('suggests nobody when conflicts could not be checked', () => {
		const states = { 'p-hale': { kind: 'unknown' as const, reason: 'failed' as const } };
		const plan = planPickSlots(picker({ advisories: { kind: 'failed' }, states }), GRADERS, null, new Map());

		expect(plan.slots.slice(1).map((slot) => slot.personnelId)).toEqual([null, null]);
		expect(plan.changed).toBe(0);
	});
});
