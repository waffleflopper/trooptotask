import { describe, expect, it } from 'vitest';
import type { OnboardingStepProgress, PersonnelOnboarding } from './onboarding.types';
import {
	comparePacketSummaries,
	isStepStalled,
	summarizePacket,
	todayIn,
	tookLong,
	typicalDaysToFinish,
	type Today
} from './onboardingStatus';

const TODAY: Today = { date: '2026-10-13', timeZone: 'America/New_York' };

function step(overrides: Partial<OnboardingStepProgress> = {}): OnboardingStepProgress {
	return {
		id: 'step',
		onboardingId: 'packet',
		stepName: 'Orientation',
		stepType: 'checkbox',
		trainingTypeId: null,
		stages: null,
		sortOrder: 0,
		completed: false,
		currentStage: null,
		notes: [],
		templateStepId: null,
		active: true,
		progressChangedAt: '2026-10-13T12:00:00.000Z',
		...overrides
	};
}

function paperwork(overrides: Partial<OnboardingStepProgress> = {}): OnboardingStepProgress {
	return step({
		stepName: 'Finance',
		stepType: 'paperwork',
		stages: ['Submitted', 'At Finance', 'Confirmed'],
		currentStage: 'At Finance',
		...overrides
	});
}

function packet(id: string, startedAt: string, steps: OnboardingStepProgress[]): PersonnelOnboarding {
	return {
		id,
		personnelId: `person-${id}`,
		startedAt,
		completedAt: null,
		cancelledAt: null,
		status: 'in_progress',
		templateId: 'template',
		steps: steps.map((s, index) => ({ ...s, id: `${id}-${s.id}-${index}`, onboardingId: id }))
	};
}

describe('days at stage', () => {
	it('reads today from the viewer time zone', () => {
		expect(todayIn('America/New_York', new Date('2026-10-14T02:00:00.000Z'))).toEqual({
			date: '2026-10-13',
			timeZone: 'America/New_York'
		});
	});
});

describe('stalled steps', () => {
	it('flags a paperwork step at exactly 7 days but not at 6', () => {
		expect(isStepStalled(paperwork({ progressChangedAt: '2026-10-07T12:00:00.000Z' }), TODAY)).toBe(false);
		expect(isStepStalled(paperwork({ progressChangedAt: '2026-10-06T12:00:00.000Z' }), TODAY)).toBe(true);
	});
});

describe('packet summary', () => {
	it('orders Stalled, Ready, On track, New with the longest stall first and older starts first', () => {
		const packets = [
			packet('new', '2026-10-01', [step(), paperwork({ currentStage: null, sortOrder: 1 })]),
			packet('on-track-late', '2026-10-05', [step({ completed: true }), paperwork({ sortOrder: 1 })]),
			packet('ready', '2026-10-09', [step({ completed: true })]),
			packet('stalled-8', '2026-09-01', [paperwork({ progressChangedAt: '2026-10-05T12:00:00.000Z' })]),
			packet('on-track-early', '2026-10-02', [step({ completed: true }), paperwork({ sortOrder: 1 })]),
			packet('stalled-12', '2026-10-01', [paperwork({ progressChangedAt: '2026-10-01T12:00:00.000Z' })])
		];

		const ordered = packets.map((p) => summarizePacket(p, TODAY)).sort(comparePacketSummaries);

		expect(ordered.map((summary) => [summary.packet.id, summary.status])).toEqual([
			['stalled-12', 'stalled'],
			['stalled-8', 'stalled'],
			['ready', 'ready'],
			['on-track-early', 'on_track'],
			['on-track-late', 'on_track'],
			['new', 'new']
		]);
	});
});

describe('typical days to finish', () => {
	const completed = (startedAt: string, completedAt: string) => ({
		status: 'completed' as const,
		startedAt,
		completedAt
	});

	it('is null with fewer than three recent completions', () => {
		expect(
			typicalDaysToFinish(
				[
					completed('2026-09-01', '2026-09-11'),
					completed('2026-09-01', '2026-09-21'),
					{ status: 'cancelled', startedAt: '2026-09-01', completedAt: null }
				],
				'2026-10-13'
			)
		).toBeNull();
	});

	it('takes the median of completions inside the 90-day window', () => {
		expect(
			typicalDaysToFinish(
				[
					completed('2026-09-01', '2026-09-11'),
					completed('2026-09-01', '2026-09-21'),
					completed('2026-07-01', '2026-07-16'),
					completed('2026-07-01', '2026-07-15')
				],
				'2026-10-13'
			)
		).toBe(15);
	});
});

describe('took long', () => {
	it('is true from the typical figure plus seven days', () => {
		expect(tookLong(18, 12)).toBe(false);
		expect(tookLong(19, 12)).toBe(true);
		expect(tookLong(400, null)).toBe(false);
	});
});
