// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CalendarEventsPageAccess } from '../../contracts';
import type { Tasking } from '../../taskings/taskingModel';
import type { CalendarEvent, EventRead } from '../eventModel';
import DeleteEventDialog from './DeleteEventDialog.svelte';

const goto = vi.hoisted(() => vi.fn());
vi.mock('$app/navigation', () => ({ goto }));

const org: CalendarEventsPageAccess = {
	orgId: 'org-a',
	orgUrlSegment: 'c-co',
	orgName: 'C Co',
	userId: '00000000-0000-4000-8000-000000000003',
	affordanceForFeatureAction: () => ({ allowed: true })
};
const event: CalendarEvent = {
	id: '00000000-0000-4000-8000-000000000301',
	title: 'Best Medic Competition',
	startsOn: '2026-10-19',
	endsOn: '2026-10-23',
	host: { kind: 'organization' },
	coordinatorUserId: '00000000-0000-4000-8000-000000000001',
	location: null,
	description: null,
	sourceReference: null,
	cancellation: null
};
const tasking = (id: string, title: string, status: Tasking['status']): Tasking => ({
	id,
	title,
	event: { id: event.id, title: event.title, startsOn: event.startsOn, endsOn: event.endsOn, cancelled: false },
	responsibility: { kind: 'organization' },
	suspenseOn: '2026-10-15',
	execution: null,
	requirement: null,
	instructions: null,
	status,
	readiness: { equipment: null, checklist: null }
});
const linked = [
	tasking('00000000-0000-4000-8000-000000000401', 'Alpha trauma lane', { kind: 'open' }),
	tasking('00000000-0000-4000-8000-000000000402', 'Bravo litter teams', {
		kind: 'blocked',
		reason: 'Litters short',
		at: '2026-10-14T00:00:00Z',
		by: null
	}),
	tasking('00000000-0000-4000-8000-000000000403', 'Submit the roster', {
		kind: 'completed',
		note: null,
		at: '2026-10-16T00:00:00Z',
		by: null
	})
];

const loaded = (taskings: Tasking[]) =>
	Promise.resolve<EventRead<{ taskings: Tasking[] }>>({ status: 'loaded', value: { taskings } });
const sentMode = (send: { mock: { calls: unknown[][] } }, call = 0) => {
	const [url, init] = send.mock.calls[call] as [string, RequestInit];
	expect(url).toBe(`/org/org-a/api/calendar-events/${event.id}`);
	expect(init.method).toBe('DELETE');
	return JSON.parse(String(init.body)).taskings;
};

function open(taskings: Tasking[] = linked) {
	const onClose = vi.fn();
	render(DeleteEventDialog, { org, event, taskings: loaded(taskings), onClose });
	return { onClose };
}

afterEach(() => {
	cleanup();
	goto.mockReset();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe('DeleteEventDialog', () => {
	it('keeps the linked Taskings as standalone unless the reader chooses to delete them', async () => {
		const send = vi.fn(async () => Response.json({ deleted: 0, kept: 3 }));
		vi.stubGlobal('fetch', send);
		open();

		const keep = await screen.findByRole('radio', { name: /Keep them as standalone/ });
		expect(keep.getAttribute('aria-checked')).toBe('true');
		await fireEvent.click(screen.getByRole('button', { name: 'Delete event' }));
		await waitFor(() => expect(send).toHaveBeenCalledOnce());
		expect(sentMode(send)).toBe('standalone');
	});

	it('sends delete, and says how many Taskings go with the Event, once the reader chooses it', async () => {
		const send = vi.fn(async () => Response.json({ deleted: 3, kept: 0 }));
		vi.stubGlobal('fetch', send);
		open(linked.slice(0, 2));

		await fireEvent.click(await screen.findByRole('radio', { name: /Delete them too/ }));
		await fireEvent.click(screen.getByRole('button', { name: 'Delete event and 2 taskings' }));
		await waitFor(() => expect(send).toHaveBeenCalledOnce());
		expect(sentMode(send)).toBe('delete');
	});
});
