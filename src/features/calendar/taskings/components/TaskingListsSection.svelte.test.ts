// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EventRead } from '../../events/eventModel';
import type { TaskingLists } from '../taskingListsModel';
import TaskingListsSection from './TaskingListsSection.svelte';

const refresh = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('$app/navigation', () => ({ invalidate: refresh, goto: vi.fn() }));

const TASKING = '00000000-0000-4000-8000-000000000101';
const LITTERS = '00000000-0000-4000-8000-000000000501';
const RADIOS = '00000000-0000-4000-8000-000000000502';
const CHECK = '00000000-0000-4000-8000-000000000601';

const lists: TaskingLists = {
	equipment: [
		{ id: LITTERS, name: 'Litters', quantity: 4, securedQuantity: 1 },
		{ id: RADIOS, name: 'Radios', quantity: 2, securedQuantity: 2 }
	],
	checklist: [{ id: CHECK, label: 'Confirm the range is booked', done: false, doneAt: null, doneBy: null }]
};

function open(
	canEdit: boolean,
	loaded: EventRead<TaskingLists> = { status: 'loaded', value: lists },
	returns: { returning: boolean; canReturn: boolean } = { returning: false, canReturn: false }
) {
	const onChanged = vi.fn();
	render(TaskingListsSection, {
		orgId: 'org-a',
		taskingId: TASKING,
		lists: Promise.resolve(loaded),
		canEdit,
		...returns,
		blocked: false,
		onChanged
	});
	return { onChanged };
}

async function choose(item: string, action: string) {
	await fireEvent.click(await screen.findByRole('button', { name: `Actions for ${item}` }));
	await fireEvent.click(await screen.findByRole('menuitem', { name: action }));
}

const checkbox = (name: string) => screen.getByRole('checkbox', { name }) as HTMLButtonElement;

function stubFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
	const send = vi.fn((url: string, init: RequestInit) => Promise.resolve(handler(url, init)));
	vi.stubGlobal('fetch', send);
	return send;
}

const body = (send: ReturnType<typeof stubFetch>, call: number) =>
	JSON.parse((send.mock.calls[call] as unknown as [string, RequestInit])[1].body as string);

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe('Tasking equipment and checklist', () => {
	it('adds equipment under one id, so a retry after a failure cannot add it twice', async () => {
		let fail = true;
		const send = stubFetch((_url, init) =>
			fail
				? new Response('boom', { status: 500 })
				: Response.json({ ...JSON.parse(init.body as string).draft, id: JSON.parse(init.body as string).id })
		);
		const { onChanged } = open(true);

		await fireEvent.click(await screen.findByRole('button', { name: 'Add equipment' }));
		await fireEvent.input(screen.getByLabelText('Equipment', { selector: '#equipment-add-name' }), {
			target: { value: 'Stretchers' }
		});
		await fireEvent.input(screen.getByLabelText('Quantity', { selector: '#equipment-add-quantity' }), {
			target: { value: '3' }
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Add to equipment' }));

		await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
		expect((screen.getByLabelText('Equipment', { selector: '#equipment-add-name' }) as HTMLInputElement).value).toBe(
			'Stretchers'
		);
		expect(onChanged).not.toHaveBeenCalled();

		fail = false;
		await fireEvent.click(screen.getByRole('button', { name: 'Add to equipment' }));
		await waitFor(() => expect(screen.getByText('Stretchers')).toBeTruthy());

		expect(body(send, 1).id).toBe(body(send, 0).id);
		expect(body(send, 1).draft).toEqual({ name: 'Stretchers', quantity: 3, securedQuantity: 0 });
		expect(screen.queryByRole('button', { name: 'Add to equipment' })).toBeNull();
		expect(onChanged).toHaveBeenCalledOnce();
	});

	it('refuses an entry without a name and sends nothing', async () => {
		const send = stubFetch(() => Response.json({}));
		open(true);

		await fireEvent.click(await screen.findByRole('button', { name: 'Add equipment' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Add to equipment' }));

		expect(send).not.toHaveBeenCalled();
		expect(screen.getByLabelText('Equipment', { selector: '#equipment-add-name' }).getAttribute('aria-invalid')).toBe(
			'true'
		);
	});

	it('secures every unit in one press and shows the requirement ready', async () => {
		const send = stubFetch(() => Response.json({ id: LITTERS, name: 'Litters', quantity: 4, securedQuantity: 4 }));
		open(true);

		await fireEvent.click(await screen.findByRole('checkbox', { name: 'Litters' }));

		await waitFor(() => expect(checkbox('Litters').getAttribute('aria-checked')).toBe('true'));
		expect(send.mock.calls[0][0]).toBe(`/org/org-a/api/calendar-taskings/${TASKING}/equipment/${LITTERS}`);
		expect(body(send, 0)).toEqual({ securedQuantity: 4 });
	});

	const closeout: TaskingLists = {
		...lists,
		equipment: [
			{ id: LITTERS, name: 'Litters', quantity: 5, securedQuantity: 4 },
			{ id: RADIOS, name: 'Radios', quantity: 2, securedQuantity: 0 }
		]
	};
	const returns = { returning: true, canReturn: true };

	it('records returns on a Completed Tasking and leaves the rest of the list closed', async () => {
		const send = stubFetch(() =>
			Response.json({ id: LITTERS, name: 'Litters', quantity: 5, securedQuantity: 4, returnedQuantity: 4 })
		);
		open(false, { status: 'loaded', value: closeout }, returns);

		await fireEvent.click(await screen.findByRole('checkbox', { name: 'Litters' }));

		await waitFor(() => expect(checkbox('Litters').getAttribute('aria-checked')).toBe('true'));
		expect(body(send, 0)).toEqual({ returnedQuantity: 4 });
		expect(screen.queryByRole('button', { name: 'Add equipment' })).toBeNull();
	});

	it('refuses a count above what was secured, even when the quantity is higher, and sends nothing', async () => {
		const send = stubFetch(() => Response.json({}));
		open(false, { status: 'loaded', value: closeout }, returns);

		await choose('Litters', 'Count returned…');
		await fireEvent.input(screen.getByLabelText(/Returned of 4/), { target: { value: '5' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Save' }));

		expect(send).not.toHaveBeenCalled();
		expect(await screen.findByText('Only 4 were secured.')).toBeTruthy();
	});
});
