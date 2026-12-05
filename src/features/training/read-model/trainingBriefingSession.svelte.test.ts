import { describe, expect, it } from 'vitest';
import {
	DEFAULT_TRAINING_BRIEFING_INPUT,
	serializeTrainingBriefingReportInput,
	type TrainingBriefingReportData,
	type TrainingBriefingReportInput
} from '../contracts';
import { buildTrainingBriefing } from '../utils/trainingBriefing';
import { TrainingBriefingSession } from './trainingBriefingSession.svelte';

function reportFor(
	input: Partial<TrainingBriefingReportInput> = {},
	scopeName = 'Test Company'
): TrainingBriefingReportData {
	return {
		input: { ...DEFAULT_TRAINING_BRIEFING_INPUT, ...input },
		organizationName: 'Test Company',
		briefing: buildTrainingBriefing({
			personnel: [],
			groups: [],
			types: [],
			records: [],
			filters: {},
			horizonDays: 90,
			asOf: '2026-09-29',
			goalPercent: 90,
			rowsBy: 'group',
			scopeName
		}),
		filterOptions: { views: [], groups: [], ranks: [], mos: [], roles: [], types: [] }
	};
}

function controlledFetch() {
	const calls: Array<{ url: string; signal: AbortSignal; respond: (response: Response) => void }> = [];
	const fetch = ((url: string, init: RequestInit) =>
		new Promise<Response>((respond) => {
			calls.push({ url, signal: init.signal as AbortSignal, respond });
		})) as unknown as typeof globalThis.fetch;
	return { calls, fetch };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup() {
	const transport = controlledFetch();
	const queries: string[] = [];
	const session = new TrainingBriefingSession({
		orgId: 'org-1',
		initialReport: reportFor(),
		fetch: transport.fetch,
		syncAddress: (input) => queries.push(serializeTrainingBriefingReportInput(input).toString())
	});
	return { session, queries, calls: transport.calls };
}

describe('Training briefing session', () => {
	it('aborts a superseded request and ignores its late answer even when the transport ignores the abort', async () => {
		const { session, calls } = setup();

		session.select({ ...DEFAULT_TRAINING_BRIEFING_INPUT, groupId: 'alpha' });
		session.select({ ...DEFAULT_TRAINING_BRIEFING_INPUT, groupId: 'bravo' });
		expect(calls[0].signal.aborted).toBe(true);

		calls[1].respond(Response.json(reportFor({ groupId: 'bravo' }, 'Bravo')));
		await flush();
		calls[0].respond(Response.json(reportFor({ groupId: 'alpha' }, 'Alpha')));
		await flush();

		expect(session.report.briefing.bottomLine.scopeName).toBe('Bravo');
		expect(session.selected.groupId).toBe('bravo');
	});
});
