// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import type { ComponentProps } from 'svelte';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FeatureKey } from '$lib/access/featureSwitches';
import type { FeatureCounts } from '$features/organization/contracts';
import Page from './+page.svelte';

const feedback = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('$lib/stores/toast.svelte', () => ({ toastStore: feedback }));
const server = vi.hoisted(() => ({ refresh: async () => {} }));
vi.mock('$app/navigation', () => ({ invalidate: () => server.refresh() }));

const COUNTS: FeatureCounts = {
	activePersonnel: 22,
	statusTypes: 6,
	trainingTypes: 8,
	trainingRecords: 912,
	criticalTaskLists: 0,
	ratingSchemeEntries: 21,
	onboardingTemplates: 0,
	calendarEvents: 0
};

type Stored = { disabledFeatures: FeatureKey[]; strengthFloorPercent: number };

function data(stored: Stored, counts: Promise<FeatureCounts> = Promise.resolve(COUNTS)) {
	return {
		orgId: 'org-a',
		orgUrlSegment: 'c-co',
		orgName: 'C Co',
		featuresSettings: { ...stored, disabledFeatures: [...stored.disabledFeatures], lossWarningWindowDays: 180, counts }
	} as unknown as ComponentProps<typeof Page>['data'];
}

function serve(
	stored: Stored,
	gate: (body: Record<string, unknown>) => Promise<Response | void> = async () => {},
	counts?: Promise<FeatureCounts>
) {
	const request = vi.fn(async (_url: string, init: RequestInit) => {
		const body = JSON.parse(String(init.body));
		const answer = await gate(body);
		if (answer) return answer;
		const change = body.featureSwitch as { feature: FeatureKey; on: boolean } | undefined;
		if (change) {
			const rest = stored.disabledFeatures.filter((key) => key !== change.feature);
			stored.disabledFeatures = change.on ? rest : [...rest, change.feature];
		}
		if (typeof body.strengthFloorPercent === 'number') stored.strengthFloorPercent = body.strengthFloorPercent;
		return Response.json({ success: true });
	});
	vi.stubGlobal('fetch', request);
	const view = render(Page, { data: data(stored, counts), form: null, params: { orgId: 'c-co' } });
	server.refresh = () => view.rerender({ data: data(stored) });
	return request;
}

function featureSwitch(name: string) {
	return screen.getByRole('switch', { name });
}

async function turnOff(name: string) {
	await fireEvent.click(featureSwitch(name));
	const confirm = await screen.findByRole('alertdialog');
	await fireEvent.click(within(confirm).getByRole('button', { name: `Turn off ${name}` }));
}

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

describe('Features settings page', () => {
	it('keeps every switch the user changed while earlier saves were still in flight', async () => {
		const stored: Stored = { disabledFeatures: ['onboarding'], strengthFloorPercent: 80 };
		const gates: (() => void)[] = [];
		serve(stored, () => new Promise<void>((pass) => gates.push(pass)));

		await turnOff('Training');
		await fireEvent.click(featureSwitch('Onboarding'));
		await fireEvent.click(featureSwitch('Training'));
		expect(featureSwitch('Training').getAttribute('aria-checked')).toBe('false');
		expect(featureSwitch('Onboarding').getAttribute('aria-checked')).toBe('true');

		await waitFor(() => expect(gates).toHaveLength(1));
		gates[0]();
		await waitFor(() => expect(gates).toHaveLength(2));
		gates[1]();

		await waitFor(() => expect(feedback.success).toHaveBeenCalledTimes(2));
		expect(stored.disabledFeatures).toEqual(['training']);
		expect(featureSwitch('Training').getAttribute('aria-checked')).toBe('false');
		expect(featureSwitch('Onboarding').getAttribute('aria-checked')).toBe('true');
	});
});
