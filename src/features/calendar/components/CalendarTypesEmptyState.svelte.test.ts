// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { statusTypesStore } from '$features/calendar/stores/statusTypes.svelte';
import { endOrganizationLifetime } from '$lib/stores/core';
import { toastStore } from '$lib/stores/toast.svelte';
import CalendarTypeSetupHost from '../test-support/CalendarTypeSetupHost.svelte';

const saved = (id: string, name: string) => ({
	id,
	name,
	color: '#16a34a',
	textColor: '#ffffff',
	shortLabel: null,
	archivedAt: null,
	rosterEffect: 'A' as const,
	sortOrder: 0
});
const created = { created: [], skipped: [], failed: [], statusTypes: [], assignmentTypes: [] };
const fetchMock = vi.fn();

beforeEach(() => {
	statusTypesStore.load([], 'alpha');
	fetchMock.mockReset();
	fetchMock.mockResolvedValue(Response.json(created));
	vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

const manager = { orgUrlSegment: 'alpha', canSetUp: { status: true, assignments: true } };
const sentBody = () => JSON.parse(fetchMock.mock.calls[0][1].body as string);

describe('CalendarTypesEmptyState', () => {
	it('offers the starter statuses to a manager, all checked, and adds the checked ones', async () => {
		render(CalendarTypeSetupHost, { props: { kind: 'status', setup: manager } });

		const boxes = screen.getAllByRole('checkbox');
		expect(boxes.every((box) => box.getAttribute('aria-checked') === 'true')).toBe(true);
		await fireEvent.click(screen.getByRole('checkbox', { name: 'Sick' }));
		await fireEvent.click(screen.getByRole('button', { name: /^Add \d/ }));

		await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
		expect(fetchMock.mock.calls[0][0]).toBe('/org/alpha/api/calendar-suggestions');
		expect(sentBody()).toEqual({
			statusIds: ['leave', 'school', 'training-tdy', 'appointment', 'other-duty-detail', 'cq-sd'],
			assignmentIds: []
		});
	});

	it('does not offer a starter status the Organization already has by name', () => {
		statusTypesStore.load(
			[
				{
					id: 's1',
					name: ' leave ',
					color: '#000000',
					textColor: '#ffffff',
					shortLabel: null,
					rosterEffect: 'A',
					sortOrder: 0,
					archivedAt: null
				}
			],
			'alpha'
		);
		render(CalendarTypeSetupHost, { props: { kind: 'status', setup: manager } });

		expect(screen.queryByRole('checkbox', { name: 'Leave' })).toBeNull();
		expect(screen.getByRole('checkbox', { name: 'School' })).toBeTruthy();
	});

	it('sends one request while a save is pending', async () => {
		let finish: (response: Response) => void = () => {};
		fetchMock.mockReturnValue(new Promise<Response>((resolve) => (finish = resolve)));
		render(CalendarTypeSetupHost, { props: { kind: 'status', setup: manager } });

		const add = screen.getByRole('button', { name: /^Add \d/ });
		await fireEvent.click(add);
		await fireEvent.click(add);

		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect((add as HTMLButtonElement).disabled).toBe(true);
		finish(Response.json(created));
		await waitFor(() => expect((add as HTMLButtonElement).disabled).toBe(false));
	});

	it('drops a starter save that settles after the user left the Organization', async () => {
		const error = vi.spyOn(toastStore, 'error').mockReturnValue('error-toast');
		let reply: (response: Response) => void = () => {};
		fetchMock.mockReturnValue(new Promise<Response>((resolve) => (reply = resolve)));
		const { unmount } = render(CalendarTypeSetupHost, { props: { kind: 'status', setup: manager } });

		await fireEvent.click(screen.getByRole('button', { name: /^Add \d/ }));
		unmount();
		endOrganizationLifetime();
		statusTypesStore.load([saved('s9', 'Reloaded')], 'alpha');
		reply(
			Response.json({
				...created,
				statusTypes: [saved('s1', 'Leave')],
				failed: [{ id: 'sick', name: 'Sick', message: 'Try again.' }]
			})
		);
		await new Promise((resolve) => setTimeout(resolve));

		expect(statusTypesStore.items.map(({ name }) => name)).toEqual(['Reloaded']);
		expect(error).not.toHaveBeenCalled();
		error.mockRestore();
	});

	it('offers no starter types to a viewer who may configure only the other kind', () => {
		render(CalendarTypeSetupHost, {
			props: { kind: 'status', setup: { orgUrlSegment: 'alpha', canSetUp: { status: false, assignments: true } } }
		});

		expect(screen.queryByRole('checkbox')).toBeNull();
		expect(screen.queryByRole('button')).toBeNull();
		expect(screen.getByText(/Ask someone who manages Calendar settings/)).toBeTruthy();
	});
});
