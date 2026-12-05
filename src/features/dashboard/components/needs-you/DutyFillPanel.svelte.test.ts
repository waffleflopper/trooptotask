// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dailyAssignmentsStore } from '$features/calendar';
import type { AssignmentType, DailyAssignment, RosterFillPreview } from '$features/calendar/contracts';
import type { Personnel } from '$features/personnel/contracts';
import type { PolicyResource } from '$lib/access/policyEvaluator';
import { fromDayNumber, toDayNumber } from '$lib/utils/dayNumber';
import type { DashboardScreenModel } from '../../read-model/dashboardScreenModel.svelte';
import DutyFillPanel from './DutyFillPanel.svelte';

const TODAY = '2026-10-19';
const FORECAST = Array.from({ length: 14 }, (_, index) => fromDayNumber(toDayNumber(TODAY) + index));

const staffDuty: AssignmentType = {
	id: 'sd',
	name: 'Staff Duty',
	shortName: 'SD',
	assignTo: 'personnel',
	color: '#b91c1c',
	poolRules: null,
	weekendMode: 'same',
	excusals: [{ personId: 'p-exempt', reason: 'Profile', startsOn: '2026-01-01' }],
	showOnCalendar: true,
	sortOrder: 0
};

function person(id: string, lastName: string): Personnel {
	return { id, rank: 'SPC', lastName, firstName: 'Ana', mos: '', clinicRole: '', groupId: null, groupName: '' };
}

const personnel = [person('p-adams', 'Adams'), person('p-baker', 'Baker'), person('p-exempt', 'Able')];

function duty(date: string, assigneeId: string): DailyAssignment {
	return { id: `${assigneeId}-${date}`, date, assignmentTypeId: 'sd', assigneeId };
}

let type = staffDuty;
const model = {
	get inputs() {
		return {
			today: TODAY,
			timeZone: 'UTC',
			forecastDays: FORECAST,
			personnel,
			availability: [],
			statusTypes: [],
			groups: [],
			specialDays: [],
			assignmentTypes: [type],
			assignments: dailyAssignmentsStore.assignments,
			page: { orgId: 'org-1' }
		};
	}
} as unknown as DashboardScreenModel;

const pick = (
	date: string,
	personId: string,
	count: number,
	more: Partial<RosterFillPreview['picks'][number]> = {}
) => ({
	date,
	personId,
	count,
	passedOver: [],
	returningFrom: null,
	...more
});

const ROTATION: RosterFillPreview = {
	picks: [
		pick('2026-10-20', 'p-adams', 4),
		pick('2026-10-21', 'p-baker', 4),
		pick('2026-10-22', 'p-adams', 5),
		pick('2026-10-23', 'p-baker', 5),
		pick('2026-10-24', 'p-adams', 6, { passedOver: [{ personId: 'p-baker', count: 6, code: 'A', reason: 'Leave' }] }),
		pick('2026-10-25', 'p-baker', 6, { returningFrom: 'Leave' }),
		pick('2026-10-26', 'p-adams', 7)
	],
	unfilled: []
};

const PREVIEW_URL = '/org/org-1/api/duty-rosters/fill/preview';

function respond(body: unknown, status = 200) {
	return Promise.resolve(new Response(JSON.stringify(body), { status }));
}

const fetchMock = vi.fn();

type Days = { from: string; through: string };

function answerPreviews(
	answer: (days: Days) => Promise<Response> = ({ from, through }) =>
		respond({ picks: ROTATION.picks.filter(({ date }) => date >= from && date <= through), unfilled: [] })
) {
	fetchMock.mockImplementation((url: string, init?: RequestInit) => {
		if (url === PREVIEW_URL) return answer(JSON.parse(String(init?.body)));
		throw new Error(`unexpected fetch ${url}`);
	});
}

function open(openDates: readonly string[], organizationWide = true) {
	dailyAssignmentsStore.load(
		[type],
		FORECAST.filter((date) => !openDates.includes(date)).map((date) => duty(date, 'p-baker')),
		'org-1'
	);
	const close = vi.fn();
	render(DutyFillPanel, {
		props: {
			model,
			access: {
				can: (_action: unknown, resource?: PolicyResource) => organizationWide || resource?.kind !== 'organization',
				isPrivileged: false
			},
			updates: {
				refreshSummary: vi.fn(),
				refreshTaskings: vi.fn(),
				retryTaskings: vi.fn(),
				retryAdminAttention: vi.fn(),
				putRecord: vi.fn()
			},
			save: (command: () => Promise<void>) => command(),
			saving: false,
			failure: null,
			close,
			assignmentTypeId: 'sd'
		}
	});
	return { close };
}

function daysToFill() {
	return screen.getByRole('list', { name: 'Days to fill' });
}

function slotNames(): string[] {
	return within(daysToFill())
		.queryAllByRole('button')
		.map((slot) => slot.getAttribute('aria-label') ?? '');
}

const ROTATION_NAMES = [
	'Tue 20: SPC Adams, Ana, swap',
	'Wed 21: SPC Baker, Ana, swap',
	'Thu 22: SPC Adams, Ana, swap',
	'Fri 23: SPC Baker, Ana, swap',
	'Sat 24: SPC Adams, Ana, swap',
	'Sun 25: SPC Baker, Ana, swap',
	'Mon 26: SPC Adams, Ana, swap'
];

beforeEach(() => {
	type = staffDuty;
	fetchMock.mockReset();
	vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe('DutyFillPanel', () => {
	it('assigns the previewed picks through the roster fill and leaves the store holding them', async () => {
		answerPreviews();
		open(FORECAST.slice(1, 8));
		await waitFor(() => expect(slotNames()).toEqual(ROTATION_NAMES));

		fetchMock.mockReturnValueOnce(
			respond({ saved: ROTATION.picks.map(({ date, personId }) => ({ ...duty(date, personId), source: 'roster' })) })
		);
		await fireEvent.click(screen.getByRole('button', { name: 'Assign all 7' }));

		await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
		const [url, request] = fetchMock.mock.calls[1];
		expect(url).toBe('/org/org-1/api/duty-rosters/fill');
		expect(JSON.parse(request.body)).toEqual({
			typeId: 'sd',
			today: TODAY,
			from: '2026-10-20',
			through: '2026-10-26',
			picks: [
				{ date: '2026-10-20', personId: 'p-adams' },
				{ date: '2026-10-21', personId: 'p-baker' },
				{ date: '2026-10-22', personId: 'p-adams' },
				{ date: '2026-10-23', personId: 'p-baker' },
				{ date: '2026-10-24', personId: 'p-adams' },
				{ date: '2026-10-25', personId: 'p-baker' },
				{ date: '2026-10-26', personId: 'p-adams' }
			]
		});
		await waitFor(() =>
			expect(
				dailyAssignmentsStore.assignments
					.filter((assignment) => assignment.date >= '2026-10-20' && assignment.date <= '2026-10-23')
					.map((assignment) => assignment.assigneeId)
			).toEqual(['p-adams', 'p-baker', 'p-adams', 'p-baker'])
		);
	});
});
