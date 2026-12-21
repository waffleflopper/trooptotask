// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CalendarEvent } from '../eventModel';
import EventDialog from './EventDialog.svelte';

const navigation = vi.hoisted(() => vi.fn());
vi.mock('$app/navigation', async (importOriginal) => ({
	...(await importOriginal<typeof import('$app/navigation')>()),
	beforeNavigate: navigation
}));

function leave() {
	const cancel = vi.fn();
	const to = { url: new URL('http://localhost/org/org-a/calendar') };
	const from = { url: new URL('http://localhost/org/org-a/calendar/events') };
	navigation.mock.lastCall![0]({ cancel, willUnload: false, type: 'popstate', from, to });
	return cancel;
}

const KIM = '00000000-0000-4000-8000-000000000001';
const LEE = '00000000-0000-4000-8000-000000000002';
const members = { [KIM]: 'sgt.kim@example.mil', [LEE]: 'ssg.lee@example.mil' };
const saved: CalendarEvent = {
	id: '00000000-0000-4000-8000-000000000101',
	title: 'Best Medic Competition',
	startsOn: '2026-10-19',
	endsOn: '2026-10-23',
	host: { kind: 'external', name: '1-1 BN' },
	coordinatorUserId: KIM,
	location: null,
	description: null,
	sourceReference: 'BN FRAGO 27-012',
	cancellation: null
};

function deferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((done) => (resolve = done));
	return { promise, resolve };
}

function open(props: Partial<{ event: CalendarEvent; onSaved: (event: CalendarEvent) => void }> = {}) {
	const onSaved = props.onSaved ?? vi.fn();
	render(EventDialog, { orgId: 'org-a', members, currentUserId: LEE, onClose: vi.fn(), ...props, onSaved });
	return { onSaved };
}

const titleInput = () => screen.getByLabelText('Title') as HTMLInputElement;

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe('EventDialog', () => {
	it('sends one edit for repeated presses and keeps the saved dates as date-only strings', async () => {
		const reply = deferred<Response>();
		const send = vi.fn((_url: string, _init: RequestInit) => reply.promise);
		vi.stubGlobal('fetch', send);
		const { onSaved } = open({ event: saved });

		await fireEvent.input(titleInput(), { target: { value: 'Best Medic 2026' } });
		const save = screen.getByRole('button', { name: 'Save changes' });
		await fireEvent.click(save);
		await fireEvent.click(save);

		expect(send).toHaveBeenCalledOnce();
		const [url, init] = send.mock.calls[0];
		expect(url).toBe(`/org/org-a/api/calendar-events/${saved.id}`);
		expect(JSON.parse(init.body as string)).toMatchObject({
			title: 'Best Medic 2026',
			startsOn: '2026-10-19',
			endsOn: '2026-10-23',
			host: { kind: 'external', name: '1-1 BN' },
			coordinatorUserId: KIM
		});

		const stored = { ...saved, title: 'Best Medic 2026' };
		reply.resolve(Response.json(stored));
		await waitFor(() => expect(onSaved).toHaveBeenCalledWith(stored));
	});

	it('drops the outside host and its source reference when the Organization hosts instead', async () => {
		const send = vi.fn(async () => Response.json(saved));
		vi.stubGlobal('fetch', send);
		open({ event: saved });

		expect((screen.getByLabelText('Source reference') as HTMLInputElement).value).toBe('BN FRAGO 27-012');
		await fireEvent.click(screen.getByRole('radio', { name: /We are hosting/ }));
		expect(screen.queryByLabelText('Hosting unit')).toBeNull();
		await fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

		await waitFor(() => expect(send).toHaveBeenCalledOnce());
		expect(JSON.parse((send.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toMatchObject({
			host: { kind: 'organization' },
			sourceReference: null
		});
	});

	it('stops a departure that would drop a draft, and lets one go when nothing was entered', async () => {
		open();
		expect(leave()).not.toHaveBeenCalled();

		await fireEvent.input(titleInput(), { target: { value: 'Range day' } });

		expect(leave()).toHaveBeenCalledOnce();
	});

	it('lets the caller leave once the event is stored', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response(JSON.stringify({ event: saved }), { status: 200 }))
		);
		// A throw inside onSaved is caught as a failed save, so what the departure did is read outside it.
		let departure: ReturnType<typeof leave> | undefined;
		const onSaved = vi.fn(() => {
			departure = leave();
		});
		open({ event: saved, onSaved });

		await fireEvent.input(titleInput(), { target: { value: 'Best Medic 2026' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(onSaved).toHaveBeenCalled();
		expect(departure).toBeDefined();
		expect(departure).not.toHaveBeenCalled();
	});
});
