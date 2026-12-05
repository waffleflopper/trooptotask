import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { onboardingStore } from './onboarding.svelte';
import type { PersonnelOnboarding } from '../onboarding.types';
import type { StartOnboardingBatchResult } from '../contracts';

const SAVED_AT = '2026-09-01T12:00:00.000Z';

const mockOnboarding: PersonnelOnboarding = {
	id: 'ob-1',
	personnelId: 'p-1',
	templateId: null,
	status: 'in_progress',
	startedAt: '2026-03-01',
	completedAt: null,
	cancelledAt: null,
	steps: [
		{
			id: 'step-1',
			onboardingId: 'ob-1',
			templateStepId: null,
			stepName: 'Inprocess',
			stepType: 'checkbox',
			trainingTypeId: null,
			stages: null,
			sortOrder: 0,
			completed: false,
			currentStage: null,
			notes: [],
			active: true,
			progressChangedAt: SAVED_AT
		}
	]
};

describe('onboardingStore - load during in-flight mutations (issue #113)', () => {
	beforeEach(() => {
		vi.restoreAllMocks();
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date(SAVED_AT));
		onboardingStore.load([], 'reset');
		onboardingStore.load([], 'org-1');
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it('ignores a start response whose body arrives after the organization changes', async () => {
		let body!: (result: StartOnboardingBatchResult) => void;
		let reading!: () => void;
		const startedReading = new Promise<void>((resolve) => {
			reading = resolve;
		});
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: true,
				json: () => {
					reading();
					return new Promise<StartOnboardingBatchResult>((resolve) => {
						body = resolve;
					});
				}
			})
		);
		const pending = onboardingStore.startOnboarding(['p-1'], '2026-03-15', 'template-1');
		await startedReading;
		onboardingStore.load([], 'org-2');
		body({ results: [{ personnelId: 'p-1', outcome: 'started', onboarding: mockOnboarding }] });
		await expect(pending).resolves.toBeNull();
		expect(onboardingStore.items).toEqual([]);
	});

	it('includes the selected start date when creating an onboarding', async () => {
		onboardingStore.load([], 'org-1');
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: true,
				status: 200,
				json: () =>
					Promise.resolve({ results: [{ personnelId: 'p-1', outcome: 'started', onboarding: mockOnboarding }] })
			})
		);

		await onboardingStore.startOnboarding(['p-1'], '2026-03-15', 'template-1');

		expect(fetch).toHaveBeenCalledWith('/org/org-1/api/onboarding', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ personnelIds: ['p-1'], templateId: 'template-1', startedAt: '2026-03-15' })
		});
	});

	it('uses the local calendar date for optimistic completion', async () => {
		const originalTimezone = process.env.TZ;
		process.env.TZ = 'America/Anchorage';
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-05-05T02:00:00.000Z'));
		onboardingStore.load([mockOnboarding], 'org-1');

		let resolveFetch!: (value: unknown) => void;
		vi.stubGlobal(
			'fetch',
			vi.fn().mockReturnValue(
				new Promise((resolve) => {
					resolveFetch = resolve;
				})
			)
		);

		try {
			const updatePromise = onboardingStore.completeOnboarding('ob-1');

			expect(onboardingStore.getById('ob-1')).toMatchObject({
				status: 'completed',
				completedAt: '2026-05-04'
			});
			expect(fetch).toHaveBeenCalledWith('/org/org-1/api/onboarding', {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ id: 'ob-1', status: 'completed', completedAt: '2026-05-04' })
			});

			resolveFetch({
				ok: true,
				status: 200,
				json: async () => ({ status: 'completed', completedAt: '2026-05-04', cancelledAt: null })
			});
			await expect(updatePromise).resolves.toBe(true);
		} finally {
			vi.useRealTimers();
			if (originalTimezone === undefined) {
				delete process.env.TZ;
			} else {
				process.env.TZ = originalTimezone;
			}
		}
	});
});
