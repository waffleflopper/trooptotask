// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import Da6SetupPage from './Da6SetupPage.svelte';
import type { Da6Setup, Da6SetupForm } from '../../utils/da6View';

const { gotoMock, saveMock, pageMock, guards } = vi.hoisted(() => ({
	guards: [] as Array<(navigation: unknown) => void>,
	gotoMock: vi.fn(),
	saveMock: vi.fn(),
	pageMock: { url: new URL('https://app.test/org/c-co/calendar/rosters/cq?setup=1') }
}));
vi.mock('$app/navigation', () => ({
	goto: gotoMock,
	invalidate: vi.fn(),
	beforeNavigate: (guard: (navigation: unknown) => void) => guards.push(guard)
}));
vi.mock('$app/state', () => ({ page: pageMock }));
vi.mock('$app/paths', () => ({ resolve: (path: string) => path }));
vi.mock('../../stores/dailyAssignments.svelte', () => ({
	dailyAssignmentsStore: { saveStartingNumbers: saveMock }
}));

const person = (personId: string, rank: string, lastName: string) => ({ personId, rank, lastName, firstName: 'A' });
const FORM: Da6SetupForm = {
	id: 'form-1',
	state: 'editable',
	weekendMode: 'separate',
	from: '2026-11-01',
	columns: [
		{ date: '2026-11-01', track: 'weekend' },
		{ date: '2026-11-02', track: 'weekday' }
	],
	rows: [person('alvarez', 'SSG', 'Alvarez'), person('kim', 'SGT', 'Kim'), person('tran', 'CPL', 'Tran')],
	numbers: [],
	remarks: []
};

function renderSetup(form: Partial<Da6SetupForm> = {}) {
	const setup: Da6Setup = {
		roster: { id: 'cq', name: 'Charge of Quarters', shortName: 'CQ' },
		today: '2026-11-01',
		form: { ...FORM, ...form }
	};
	return render(Da6SetupPage, { orgName: 'C Co, 526th BSB', orgUrlSegment: 'c-co', setup });
}

const input = (name: string) => screen.getByRole('textbox', { name }) as HTMLInputElement;

function leaveTo(path: string) {
	const cancel = vi.fn();
	for (const guard of guards)
		guard({ cancel, to: { url: new URL(path, 'https://app.test') }, from: null, type: 'link', willUnload: false });
	return cancel;
}

afterEach(() => {
	guards.length = 0;
	cleanup();
	gotoMock.mockReset();
	saveMock.mockReset();
});

describe('DA 6 setup mode', () => {
	it('saves the typed numbers, then opens the DA 6', async () => {
		saveMock.mockResolvedValue({ status: 'saved' });
		renderSetup();

		await fireEvent.input(input('SSG Alvarez, weekend and holiday starting number'), { target: { value: '3' } });
		await fireEvent.input(input('SGT Kim, weekday starting number'), { target: { value: '1a1' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Save starting numbers' }));

		expect(saveMock).toHaveBeenCalledWith(
			expect.objectContaining({
				typeId: 'cq',
				formId: 'form-1',
				numbers: expect.arrayContaining([
					{ personId: 'alvarez', track: 'weekend', count: 3 },
					{ personId: 'kim', track: 'weekday', count: 11 }
				])
			})
		);
		expect(gotoMock).toHaveBeenCalledWith('/org/c-co/calendar/rosters/cq', { replace: true });
	});

	it('sends every shown box, with an empty one as a clear, so a number with no box is never touched', async () => {
		saveMock.mockResolvedValue({ status: 'saved' });
		renderSetup({
			rows: [person('alvarez', 'SSG', 'Alvarez'), person('tran', 'CPL', 'Tran')],
			numbers: [
				{ personId: 'alvarez', track: 'weekend', count: 7 },
				{ personId: 'kim', track: 'weekday', count: 9 }
			]
		});

		await fireEvent.input(input('SSG Alvarez, weekend and holiday starting number'), { target: { value: '' } });
		await fireEvent.input(input('CPL Tran, weekday starting number'), { target: { value: '2' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Save starting numbers' }));

		expect(saveMock.mock.calls[0][0].numbers).toEqual([
			{ personId: 'alvarez', track: 'weekend', count: null },
			{ personId: 'tran', track: 'weekend', count: null },
			{ personId: 'alvarez', track: 'weekday', count: null },
			{ personId: 'tran', track: 'weekday', count: 2 }
		]);
	});
});

describe('leaving DA 6 setup with typed numbers', () => {
	it('lets an untouched form go straight away', () => {
		renderSetup();
		expect(leaveTo('/org/c-co/calendar')).not.toHaveBeenCalled();
		expect(screen.queryByRole('alertdialog')).toBeNull();
	});

	it('lets a form go once typed numbers are put back to what is saved', async () => {
		renderSetup({ numbers: [{ personId: 'alvarez', track: 'weekend', count: 7 }] });
		const alvarez = input('SSG Alvarez, weekend and holiday starting number');
		await fireEvent.input(alvarez, { target: { value: '8' } });
		await fireEvent.input(alvarez, { target: { value: '7' } });
		expect(leaveTo('/org/c-co/calendar')).not.toHaveBeenCalled();
	});

	it('stops a typed form, asks, and leaves only after the numbers are discarded', async () => {
		renderSetup();
		await fireEvent.input(input('SSG Alvarez, weekend and holiday starting number'), { target: { value: '3' } });

		const cancel = leaveTo('/org/c-co/calendar');
		expect(cancel).toHaveBeenCalledTimes(1);
		const ask = await screen.findByRole('alertdialog');
		expect(gotoMock).not.toHaveBeenCalled();

		await fireEvent.click(within(ask).getByRole('button', { name: 'Keep editing' }));
		await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
		expect(input('SSG Alvarez, weekend and holiday starting number').value).toBe('3');
		expect(gotoMock).not.toHaveBeenCalled();

		leaveTo('/org/c-co/calendar');
		await fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: /^Discard/ }));
		expect(gotoMock).toHaveBeenCalledWith('/org/c-co/calendar', { replace: true });
	});

	it('does not ask after the numbers were saved', async () => {
		saveMock.mockResolvedValue({ status: 'saved' });
		renderSetup();
		await fireEvent.input(input('SSG Alvarez, weekend and holiday starting number'), { target: { value: '3' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Save starting numbers' }));
		await waitFor(() => expect(gotoMock).toHaveBeenCalled());

		expect(leaveTo('/org/c-co/calendar/rosters/cq')).not.toHaveBeenCalled();
	});
});
