import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { error } from '@sveltejs/kit';
import type { Cookies } from '@sveltejs/kit';
import { CALENDAR_ANCHOR_COOKIE } from '$features/calendar/index.server';
import { VIEWER_TIME_ZONE_COOKIE } from '$lib/utils/viewerTimeZone';
import type { Personnel } from '$features/personnel/contracts';
import type {
	AssignmentType,
	AvailabilityEntry,
	SpecialDay,
	StatusType,
	DailyAssignment
} from '$features/calendar/contracts';
import type { Group } from '$features/personnel/contracts';
import type { CalendarBootstrap } from '$features/calendar/index.server';
import type { AdmittedOrganizationRequest } from '$lib/server/adapters/admission.server';

const {
	loadWithRequestMock,
	fetchCalendarBootstrapMock,
	getActiveOnboardingPersonnelIdsMock,
	createRequestCalendarWorkspaceContextMock
} = vi.hoisted(() => ({
	loadWithRequestMock: vi.fn(),
	fetchCalendarBootstrapMock: vi.fn(),
	getActiveOnboardingPersonnelIdsMock: vi.fn(),
	createRequestCalendarWorkspaceContextMock: vi.fn()
}));

vi.mock('$lib/server/adapters/calendarRequestContexts.server', async () => {
	const actual = await vi.importActual<typeof import('$lib/server/adapters/calendarRequestContexts.server')>(
		'$lib/server/adapters/calendarRequestContexts.server'
	);
	return {
		...actual,
		createRequestCalendarWorkspaceContext: createRequestCalendarWorkspaceContextMock
	};
});

vi.mock('$lib/server/adapters/httpAdapter', async () => {
	const actual = await vi.importActual<typeof import('$lib/server/adapters/httpAdapter')>(
		'$lib/server/adapters/httpAdapter'
	);
	return {
		...actual,
		loadWithRequest: loadWithRequestMock
	};
});

vi.mock('$features/calendar/index.server', async () => {
	const actual = await vi.importActual<typeof import('$features/calendar/index.server')>(
		'$features/calendar/index.server'
	);
	return {
		...actual,
		fetchCalendarBootstrap: fetchCalendarBootstrapMock,
		getActiveOnboardingPersonnelIds: getActiveOnboardingPersonnelIdsMock
	};
});

import { streamCalendarWorkspaceBootstrap } from './calendarWorkspaceDelivery.server';

function makeHttpError(status: number, message: string): unknown {
	try {
		error(status, message);
	} catch (cause) {
		return cause;
	}
}

describe('streamCalendarWorkspaceBootstrap', () => {
	const orgId = '11111111-1111-1111-1111-111111111111';
	const request = { auth: { orgId } } as AdmittedOrganizationRequest;
	const emptyCookies = {
		get: vi.fn(() => undefined),
		getAll: () => []
	} as unknown as Cookies;
	const availabilityEntries = Promise.resolve([{ id: 'av1', personnelId: 'p1' } as AvailabilityEntry]);
	const specialDays = Promise.resolve([{ id: 'sd1', name: 'Training Holiday', date: '2026-05-25' } as SpecialDay]);
	const dailyAssignments = Promise.resolve([{ id: 'da1', date: '2026-05-01' } as DailyAssignment]);
	const calendarBootstrap: Omit<CalendarBootstrap, 'activeOnboardingPersonnelIds'> = {
		rangeStart: '2026-03-01',
		rangeEnd: '2026-05-31',
		availabilityRange: { rangeStart: '2026-04-01', rangeEnd: '2026-05-31' },
		availabilityEntries,
		specialDays,
		specialDaysRange: { rangeStart: '2025-01-01', rangeEnd: '2028-12-31' },
		assignmentTypes: [{ id: 'at1', name: 'CQ' } as AssignmentType],
		dailyAssignments,
		pinnedGroups: ['Alpha'],

		personnel: [{ id: 'p1', firstName: 'John', lastName: 'Smith' } as Personnel],
		groups: [{ id: 'g1', name: 'Alpha', sortOrder: 0 } as Group],
		statusTypes: [{ id: 'st1', name: 'Leave' } as StatusType],
		lossWarningWindowDays: 180
	};

	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-04-10T12:00:00Z'));
		vi.clearAllMocks();
		fetchCalendarBootstrapMock.mockResolvedValue(calendarBootstrap);
		getActiveOnboardingPersonnelIdsMock.mockResolvedValue(['p1']);
		createRequestCalendarWorkspaceContextMock.mockReturnValue({ auth: { orgId } });
		loadWithRequestMock.mockImplementation((request, config) => {
			const data = Promise.resolve().then(() => config.fn(config.context(request)));
			return config.defer ? Promise.resolve({ data }) : data;
		});
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('settles a revoked Calendar grant as restricted instead of streaming a rejected workspace', async () => {
		let deny!: (reason: unknown) => void;
		const data = new Promise<never>((_resolve, reject) => {
			deny = reject;
		});
		loadWithRequestMock.mockResolvedValueOnce({ data });

		const routeData = await streamCalendarWorkspaceBootstrap({
			request,
			cookies: emptyCookies
		});

		const result = routeData.calendar.data.then(
			(value) => ({ value }),
			(cause) => ({ cause })
		);
		deny(makeHttpError(403, 'Calendar access denied'));
		expect(await result).toEqual({ value: { laneKey: 'calendar', access: 'restricted' } });
	});

	it('covers the Settings years around today when the saved anchor is in another year', async () => {
		const cookies = {
			get: vi.fn((name: string) => (name === CALENDAR_ANCHOR_COOKIE ? '2025-05-01' : undefined)),
			getAll: () => []
		} as unknown as Cookies;

		const routeData = await streamCalendarWorkspaceBootstrap({ request, cookies });
		await routeData.calendar.data;

		expect(fetchCalendarBootstrapMock).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({ specialDaysRange: { rangeStart: '2024-01-01', rangeEnd: '2028-12-31' } })
		);
	});

	it("asks for the opening range Events on the viewer's day, not the server's", async () => {
		const cookies = {
			get: vi.fn((name: string) => (name === VIEWER_TIME_ZONE_COOKIE ? 'Pacific/Auckland' : undefined)),
			getAll: () => []
		} as unknown as Cookies;

		const routeData = await streamCalendarWorkspaceBootstrap({ request, cookies }, { openingEvents: true });
		await routeData.calendar.data;

		expect(fetchCalendarBootstrapMock).toHaveBeenCalledWith(
			expect.anything(),
			expect.objectContaining({ today: '2026-04-11' })
		);
	});

	it('asks for no Events unless the page shows them', async () => {
		const routeData = await streamCalendarWorkspaceBootstrap({ request, cookies: emptyCookies });
		await routeData.calendar.data;

		expect(fetchCalendarBootstrapMock).toHaveBeenCalledWith(
			expect.anything(),
			expect.not.objectContaining({ today: expect.anything() })
		);
	});

	it('prefers the client-local anchor date and loads the special-day catalog years around it', async () => {
		const cookies = {
			get: vi.fn((name: string) => (name === CALENDAR_ANCHOR_COOKIE ? '2026-05-01' : undefined)),
			getAll: () => [
				{ name: CALENDAR_ANCHOR_COOKIE, value: '2026-05-01' },
				{ name: 't2t-confirmed-tab1', value: '7' },
				{ name: 't2t-confirmed-tab2', value: 'not a number' }
			]
		} as unknown as Cookies;
		fetchCalendarBootstrapMock.mockImplementationOnce((_ctx, input) =>
			Promise.resolve({
				...calendarBootstrap,
				rangeStart: input.rangeStart,
				rangeEnd: input.rangeEnd,
				availabilityRange: input.availabilityRange!,
				specialDays: Promise.resolve([
					{
						id: 'sd-wide',
						name: 'Settings special day',
						date: `${input.specialDaysRange?.rangeStart}..${input.specialDaysRange?.rangeEnd}`
					} as SpecialDay
				])
			})
		);

		const routeData = await streamCalendarWorkspaceBootstrap({
			request,
			cookies
		});
		const workspace = await routeData.calendar.data;
		if ('access' in workspace) throw new Error('Expected an authorized Calendar workspace');

		expect(workspace.data.rangeStart).toBe('2026-05-01');
		expect(workspace.data.rangeEnd).toBe('2026-06-30');
		await expect(workspace.data.specialDays).resolves.toEqual([
			expect.objectContaining({ id: 'sd-wide', date: '2025-01-01..2028-12-31' })
		]);
		expect(workspace.hydration.calendarAssignments.range).toEqual({ rangeStart: '2026-05-01', rangeEnd: '2026-06-30' });
		expect(workspace.hydration.availabilityEntries.range).toEqual({ rangeStart: '2026-04-09', rangeEnd: '2026-06-30' });
		expect(workspace.hydration.confirmedChangesByTab).toEqual({ tab1: 7 });
	});
});
