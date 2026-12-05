// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import type { ComponentProps } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LossCandidate } from '$features/personnel/contracts';
import type { GroupReadiness, PoliciesSettingsData } from '../policiesSettings';
import Page from './+page.svelte';

const feedback = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('$lib/stores/toast.svelte', () => ({ toastStore: feedback }));

const GROUPS: GroupReadiness[] = [
	{ name: '2nd PLT', ready: 81, applicable: 100, percent: 81 },
	{ name: 'Maint PLT', ready: 78, applicable: 100, percent: 78 },
	{ name: 'HQ PLT', ready: 95, applicable: 100, percent: 95 }
];

const PEOPLE: LossCandidate[] = [
	{ id: 'kim', rank: 'SGT', lastName: 'Kim', ets: '2026-11-20', deros: null, groupId: null },
	{ id: 'reed', rank: 'SPC', lastName: 'Reed', ets: null, deros: '2027-03-02', groupId: null },
	{ id: 'diaz', rank: 'PFC', lastName: 'Diaz', ets: '2027-03-31', deros: null, groupId: null }
];

function policies(overrides: Partial<PoliciesSettingsData> = {}): PoliciesSettingsData {
	return {
		lossWarningWindowDays: 180,
		trainingReadinessGoalPercent: 90,
		archiveRetentionMonths: 24,
		today: '2026-10-21',
		lossCandidates: Promise.resolve(PEOPLE),
		oldestArchivedAt: '2024-11-02T03:00:00.000Z',
		groupReadiness: Promise.resolve(GROUPS),
		...overrides
	};
}

function data(policiesSettings: PoliciesSettingsData, orgId = 'org-a') {
	return {
		orgId,
		orgUrlSegment: `slug-${orgId}`,
		orgName: 'C Co',
		policiesSettings
	} as unknown as ComponentProps<typeof Page>['data'];
}

function show(policiesSettings = policies()) {
	return render(Page, { data: data(policiesSettings), form: null, params: { orgId: 'slug-org-a' } });
}

async function showStreamed(policiesSettings = policies()) {
	const view = show(policiesSettings);
	await waitFor(() => expect(sentence('loss-warning-window')).toMatch(/flagged today/));
	return view;
}

function stubFetch(answer: () => Promise<Response> = async () => Response.json({ success: true })) {
	const request = vi.fn((_url: string, _init: RequestInit) => answer());
	vi.stubGlobal('fetch', request);
	return request;
}

function sentence(id: string) {
	return document.getElementById(`${id}-sentence`)?.textContent?.replace(/\s+/g, ' ').trim();
}

const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date('2026-10-21T12:00:00.000Z'));
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

describe('Policies settings page', () => {
	it('saves one row through the settings endpoint and compares later drafts with the new value', async () => {
		const request = stubFetch();
		await showStreamed();

		await fireEvent.input(field('Loss warning window'), { target: { value: '140' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Save loss warning window' }));

		await waitFor(() => expect(screen.getAllByText('Saved')).toHaveLength(3));
		expect(request).toHaveBeenCalledOnce();
		expect(request.mock.calls[0][0]).toBe('/org/slug-org-a/api/organization/settings');
		expect(JSON.parse(String(request.mock.calls[0][1].body))).toEqual({ lossWarningWindowDays: 140 });
		expect(sentence('loss-warning-window')).toBe('At 140 days, 2 people are flagged today.');

		await fireEvent.input(field('Loss warning window'), { target: { value: '180' } });
		expect(sentence('loss-warning-window')).toBe(
			"At 180 days, 3 people are flagged today (was 2 at 140). PFC Diaz's ETS on 31 Mar 2027 would join."
		);
	});

	it('mutes the rows of features that are off, says why and still saves them', async () => {
		const request = stubFetch();
		show(policies({ lossCandidates: null, groupReadiness: null }));

		expect(sentence('loss-warning-window')).toBe(
			"Losses and awards is off for C Co, so no one is flagged. The window applies again when it's back on."
		);
		expect(sentence('training-readiness-goal')).toBe(
			'Training is off for C Co, so no group is graded against the goal. It applies again when Training is back on.'
		);

		await fireEvent.input(field('Training readiness goal'), { target: { value: '85' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Save training readiness goal' }));
		await waitFor(() => expect(feedback.success).toHaveBeenCalledOnce());
		expect(JSON.parse(String(request.mock.calls[0][1].body))).toEqual({ trainingReadinessGoalPercent: 85 });
	});

	it.each(['0'])(
		'states the range for the invalid draft %j and refuses to save it with an error on the field',
		async (value) => {
			const request = stubFetch();
			show();
			const input = field('Training readiness goal');

			await fireEvent.input(input, { target: { value } });
			expect(sentence('training-readiness-goal')).toBe('Enter a whole percent from 1 to 100.');
			await fireEvent.click(screen.getByRole('button', { name: 'Save training readiness goal' }));

			await waitFor(() => expect(input.getAttribute('aria-invalid')).toBe('true'));
			const error = document.getElementById('training-readiness-goal-error');
			expect(error?.textContent?.trim()).toBe('The training readiness goal must be a whole number from 1 to 100.');
			expect(input.getAttribute('aria-describedby')?.split(' ')).toContain('training-readiness-goal-error');
			expect(request).not.toHaveBeenCalled();
		}
	);

	it('drops a pending save confirmation after switching to another unit', async () => {
		let answer!: (response: Response) => void;
		stubFetch(() => new Promise((resolve) => (answer = resolve)));
		const view = show();

		await fireEvent.input(field('Archive retention'), { target: { value: '48' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Save archive retention' }));
		await view.rerender({ data: data(policies(), 'org-b') });
		expect(field('Archive retention').value).toBe('24');

		answer(Response.json({ success: true }));
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => Response.json({ success: true }))
		);
		await fireEvent.input(field('Archive retention'), { target: { value: '60' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Save archive retention' }));
		await waitFor(() => expect(screen.getAllByText('Saved')).toHaveLength(3));
		expect(feedback.success).toHaveBeenCalledOnce();
	});
});
