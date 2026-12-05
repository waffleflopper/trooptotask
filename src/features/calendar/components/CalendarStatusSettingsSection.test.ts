// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import CalendarStatusSettingsSection from './CalendarStatusSettingsSection.svelte';
import { statusTypesStore } from '$features/calendar/stores/statusTypes.svelte';
import type { StatusType } from '$features/calendar/contracts';

const status = (id: string, name: string, sortOrder: number): StatusType => ({
	id,
	name,
	color: '#48bb78',
	textColor: '#ffffff',
	shortLabel: null,
	rosterEffect: 'A',
	sortOrder,
	archivedAt: null
});
const leave = status('leave', 'Leave', 0);
const school = status('school', 'School', 1);
const sick = status('sick', 'Sick', 2);

const reply = (code: number, body: unknown) => ({
	ok: code >= 200 && code < 300,
	status: code,
	json: () => Promise.resolve(body),
	text: () => Promise.resolve(JSON.stringify(body))
});

const grip = (name: string) => screen.getByRole('button', { name: `Reorder ${name}` }) as HTMLButtonElement;
const shownOrder = () =>
	screen.getAllByRole('button', { name: /^Reorder / }).map((button) => button.getAttribute('aria-label'));

describe('Status order in Calendar settings', () => {
	beforeEach(() => {
		statusTypesStore.load([leave, school, sick], 'org-1');
	});

	afterEach(() => {
		cleanup();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('keeps the grip usable and focused while a save is held, then saves later moves in one follow-up', async () => {
		const puts: Array<{ body: unknown; answer: (value: unknown) => void }> = [];
		vi.stubGlobal(
			'fetch',
			vi.fn(
				(_url: string, init?: RequestInit) =>
					new Promise((answer) => puts.push({ body: JSON.parse(String(init?.body)), answer }))
			)
		);
		render(CalendarStatusSettingsSection, { props: { canMutate: true, searchQuery: '' } });
		grip('Leave').focus();

		await fireEvent.keyDown(grip('Leave'), { key: 'ArrowDown' });
		await fireEvent.keyDown(grip('Leave'), { key: 'ArrowDown' });

		expect(grip('Leave').disabled).toBe(false);
		expect(document.activeElement).toBe(grip('Leave'));
		expect(shownOrder()).toEqual(['Reorder School', 'Reorder Sick', 'Reorder Leave']);
		expect(puts.map(({ body }) => body)).toEqual([
			{ statusTypeIds: ['school', 'leave', 'sick'], expectedStatusTypeIds: ['leave', 'school', 'sick'] }
		]);

		puts[0].answer(reply(200, { success: true }));
		await waitFor(() => expect(puts).toHaveLength(2));
		expect(puts[1].body).toEqual({
			statusTypeIds: ['school', 'sick', 'leave'],
			expectedStatusTypeIds: ['school', 'leave', 'sick']
		});
		puts[1].answer(reply(200, { success: true }));
		await waitFor(() => expect(statusTypesStore.orderBusy).toBe(false));
		expect(statusTypesStore.items.map((type) => type.id)).toEqual(['school', 'sick', 'leave']);
	});
});

type Sent = { url: string; method: string; body: Record<string, unknown> };

function stubCatalog() {
	const sent: Sent[] = [];
	vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
		const method = init.method ?? 'GET';
		const body = init.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : {};
		sent.push({ url, method, body });
		if (url.endsWith('/archive')) return Response.json({ archivedAt: body.archived ? '2030-03-04T05:06:07Z' : null });
		throw new Error(`Unexpected request ${method} ${url}`);
	});
	return sent;
}

describe('Archived status types in Calendar settings', () => {
	afterEach(() => {
		cleanup();
		statusTypesStore.load([], 'org-cleanup');
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('archives a status after asking, and moves it to the Archived list', async () => {
		statusTypesStore.load([leave, school], 'org-1');
		const sent = stubCatalog();
		render(CalendarStatusSettingsSection, { props: { canMutate: true, searchQuery: '' } });

		await fireEvent.click(screen.getByRole('button', { name: 'More actions for Leave' }));
		await fireEvent.click(await screen.findByRole('menuitem', { name: 'Archive' }));
		expect(sent).toEqual([]);
		await fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Archive' }));

		await waitFor(() => expect(screen.queryByRole('button', { name: 'More actions for Leave' })).toBeNull());
		expect(sent).toEqual([
			{ url: '/org/org-1/api/status-types/archive', method: 'PUT', body: { id: 'leave', archived: true } }
		]);
		expect(screen.getByRole('button', { name: /^Archived/ }).textContent).toContain('1');
		expect(statusTypesStore.active.map((type) => type.id)).toEqual(['school']);
	});
});
