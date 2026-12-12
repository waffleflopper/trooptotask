import { beforeEach, describe, expect, it, vi } from 'vitest';

const { streamCalendarWorkspaceBootstrapMock } = vi.hoisted(() => ({ streamCalendarWorkspaceBootstrapMock: vi.fn() }));

vi.mock('$lib/server/adapters/requestContexts.server', () => ({ buildLayoutRequest: async () => ({}) }));
vi.mock('./calendarWorkspaceDelivery.server', () => ({
	streamCalendarWorkspaceBootstrap: streamCalendarWorkspaceBootstrapMock
}));

import { _createCalendarLayoutLoad } from './+layout.server';

type CalendarLayoutEvent = Parameters<ReturnType<typeof _createCalendarLayoutLoad>>[0];

function eventOn(routeId: string): CalendarLayoutEvent {
	return {
		locals: {} as App.Locals,
		cookies: { getAll: () => [] } as unknown as import('@sveltejs/kit').Cookies,
		params: { orgId: 'org' },
		route: { id: routeId },
		depends: vi.fn()
	} as unknown as CalendarLayoutEvent;
}

describe('Calendar layout load', () => {
	beforeEach(() => {
		streamCalendarWorkspaceBootstrapMock.mockReset().mockResolvedValue({});
	});

	it('streams the opening range Events only for the Calendar page itself', async () => {
		await _createCalendarLayoutLoad()(eventOn('/org/[orgId]/calendar'));

		expect(streamCalendarWorkspaceBootstrapMock).toHaveBeenCalledWith(expect.anything(), { openingEvents: true });
	});

	it.each(['/org/[orgId]/calendar/assignments', '/org/[orgId]/calendar/settings', '/org/[orgId]/calendar/reports'])(
		'reads no Events for %s, which never shows them',
		async (routeId) => {
			await _createCalendarLayoutLoad()(eventOn(routeId));

			expect(streamCalendarWorkspaceBootstrapMock).toHaveBeenCalledWith(expect.anything(), { openingEvents: false });
		}
	);
});
