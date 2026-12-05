// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Personnel } from '$features/personnel/contracts';
import type { PersonnelTraining, TrainingType } from '$features/training/training.types';
import {
	DEFAULT_TRAINING_BRIEFING_INPUT,
	type BriefingScope,
	type TrainingBriefingDetail,
	type TrainingBriefingDetailRow,
	type TrainingBriefingReportData,
	type TrainingBriefingReportInput
} from '../contracts';
import { buildTrainingBriefing } from '../utils/trainingBriefing';
import TrainingReportsPage from './TrainingReportsPage.svelte';

const address = vi.hoisted(() => {
	const address = {
		url: new URL('http://localhost/org/org-1/training/reports'),
		shallow: null as { url: URL } | null,
		state: {} as object,
		goto: vi.fn(async (href: string, options: { state: object }) => {
			address.shallow = { url: new URL(href, address.url) };
			address.state = options.state;
		})
	};
	return address;
});
vi.mock('$app/state', () => ({ page: address }));
vi.mock('$app/navigation', () => ({ goto: address.goto }));

const CPR: TrainingType = {
	id: 'cpr',
	name: 'CPR',
	description: null,
	expirationMonths: 12,
	warningDaysYellow: 60,
	warningDaysOrange: 30,
	appliesToRoles: [],
	appliesToMos: [],
	appliesToRanks: [],
	excludedRoles: [],
	excludedMos: [],
	excludedRanks: [],
	color: '#22c55e',
	sortOrder: 0,
	expirationDateOnly: false,
	canBeExempted: false,
	exemptPersonnelIds: [],
	isOptional: false,
	archivedAt: null
};

function soldier(id: string, groupId: string, groupName: string): Personnel {
	return { id, rank: 'SGT', lastName: id, firstName: 'Pat', mos: '68W', clinicRole: 'Medic', groupId, groupName };
}

function completion(personnelId: string, expires: string): PersonnelTraining {
	return {
		id: `pt-${personnelId}`,
		personnelId,
		trainingTypeId: 'cpr',
		completionDate: `${Number(expires.slice(0, 4)) - 1}${expires.slice(4)}`,
		expirationDate: null,
		notes: null,
		certificateUrl: null
	};
}

function reportFor(
	input: Partial<TrainingBriefingReportInput> = {},
	types = [CPR],
	asOf = '2026-09-29'
): TrainingBriefingReportData {
	const canonical = { ...DEFAULT_TRAINING_BRIEFING_INPUT, ...input };
	return {
		input: canonical,
		organizationName: 'Test Company',
		briefing: buildTrainingBriefing({
			personnel: [soldier('a1', 'alpha', 'Alpha'), soldier('a2', 'alpha', 'Alpha'), soldier('b1', 'bravo', 'Bravo')],
			groups: [
				{ id: 'alpha', name: 'Alpha', sortOrder: 0, parentId: null, depth: 1 },
				{ id: 'bravo', name: 'Bravo', sortOrder: 1, parentId: null, depth: 1 }
			],
			types,
			records: [completion('a1', '2026-10-20'), completion('a2', '2030-01-01')],
			filters: {},
			horizonDays: canonical.horizonDays,
			asOf,
			goalPercent: 90,
			rowsBy: canonical.rowsBy,
			scopeName: 'Test Company'
		}),
		filterOptions: {
			views: [],
			groups: [
				{ id: 'alpha', name: 'Alpha' },
				{ id: 'bravo', name: 'Bravo' }
			],
			ranks: ['SGT'],
			mos: ['68W'],
			roles: ['Medic'],
			types: [{ id: 'cpr', name: 'CPR' }]
		}
	};
}

function renderPage(fetchImpl = vi.fn<typeof fetch>(), initialReport = reportFor()) {
	render(TrainingReportsPage, { props: { orgId: 'org-1', initialReport, fetch: fetchImpl } });
	return fetchImpl;
}

function detailRow(name: string, overrides: Partial<TrainingBriefingDetailRow> = {}): TrainingBriefingDetailRow {
	return {
		personId: name,
		rank: 'SGT',
		name: `${name}, Pat`,
		groupName: 'Alpha',
		typeId: 'cpr',
		typeName: 'CPR',
		status: 'warning-yellow',
		label: '21d left',
		expirationDate: '2026-10-20',
		lapseDate: '2026-10-21',
		lapsesInHorizon: true,
		...overrides
	};
}

function detailPage(scope: BriefingScope, page: number, names: string[], totalRows = names.length, pageSize = 25) {
	const detail: TrainingBriefingDetail = {
		scope,
		rows: names.map((name) => detailRow(name)),
		totalRows,
		page,
		pageSize,
		totalPages: Math.ceil(totalRows / pageSize)
	};
	return detail;
}

afterEach(() => {
	cleanup();
	address.goto.mockClear();
	address.shallow = null;
	vi.unstubAllGlobals();
});

describe('Training Reports briefing page', () => {
	it('exports the whole filtered briefing even while one cell is drilled into', async () => {
		vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:report', revokeObjectURL: () => {} }));
		const fetchImpl = vi.fn<typeof fetch>(async (url) =>
			String(url).includes('/detail?')
				? Response.json(detailPage({ kind: 'cell', rowKey: null, typeId: 'cpr' }, 1, ['a1', 'b1']))
				: new Response(new Blob(['xlsx']))
		);
		renderPage(fetchImpl);

		await fireEvent.click(screen.getByRole('button', { name: /^Total, CPR: 67% ready today/ }));
		await screen.findByRole('table', { name: 'Affected soldiers' });
		await fireEvent.click(screen.getByRole('button', { name: 'Export Excel' }));

		await waitFor(() => expect(fetchImpl).toHaveBeenCalledWith('/org/org-1/api/training-reports/export'));
	});
});
