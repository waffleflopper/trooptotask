// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import DutyPicker from './DutyPicker.svelte';
import type { DutyPickerOption } from '$features/calendar/utils/dutyPickerOptions';

afterEach(() => {
	cleanup();
	document.body.innerHTML = '';
});

const OPTIONS: DutyPickerOption[] = [
	{ kind: 'personnel', id: 'p-hale', prefix: 'SSG', label: 'Hale, Corey', current: false, count: 12, offRoster: false },
	{
		kind: 'personnel',
		id: 'p-liang',
		prefix: 'SPC',
		label: 'Liang, Wei',
		unavailable: 'Leave (A)',
		current: false,
		count: 11,
		offRoster: false
	},
	{
		kind: 'personnel',
		id: 'p-ortiz',
		prefix: 'SPC',
		label: 'Ortiz, Lucia',
		current: false,
		count: 3,
		offRoster: false
	},
	{ kind: 'personnel', id: 'p-moreno', prefix: '1SG', label: 'Moreno, Ana', current: false, offRoster: true }
];

function renderPicker(
	props: {
		assignTo?: 'personnel' | 'group';
		options?: DutyPickerOption[];
		onAssign?: (id: string) => Promise<boolean>;
	} = {}
) {
	const anchor = document.createElement('button');
	anchor.textContent = '+';
	document.body.append(anchor);
	const onAssign = vi.fn(props.onAssign ?? (async () => true));
	const onClose = vi.fn(() => view.unmount());
	const view = render(DutyPicker, {
		props: {
			typeName: 'Staff Duty',
			assignTo: props.assignTo ?? 'personnel',
			date: new Date(2026, 9, 27),
			anchor,
			options: props.options ?? OPTIONS,
			onAssign,
			onClose
		}
	});
	return { anchor, onAssign, onClose };
}

describe('DutyPicker', () => {
	describe('choosing an unavailable person', () => {
		const choose = async () =>
			fireEvent.click(await screen.findByRole('option', { name: /Liang, Wei, count 11, unavailable/ }));

		it('asks first, naming the person and the reason, and saves nothing until Assign anyway', async () => {
			const { onAssign, onClose } = renderPicker();

			await choose();

			const confirm = await screen.findByRole('group', { name: /Liang, Wei is unavailable: Leave \(A\)/ });
			expect(onAssign).not.toHaveBeenCalled();
			expect(screen.queryByRole('option')).toBeNull();
			await fireEvent.click(within(confirm).getByRole('button', { name: 'Assign anyway' }));

			await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
			expect(onAssign).toHaveBeenCalledExactlyOnceWith('p-liang');
			expect(onClose).toHaveBeenCalledTimes(1);
		});
	});

	it('lists everyone off the roster when no one is in the pool that day, rather than nothing', async () => {
		const { onAssign } = renderPicker({ options: OPTIONS.map((option) => ({ ...option, offRoster: true })) });

		const dialog = await screen.findByRole('dialog', { name: 'Staff Duty, Tue 27 Oct' });
		expect(
			within(dialog)
				.getAllByRole('option')
				.map((option) => option.getAttribute('aria-label'))
		).toEqual([
			'SSG Hale, Corey, count 12, not on this roster',
			'SPC Liang, Wei, count 11, unavailable: Leave (A), not on this roster',
			'SPC Ortiz, Lucia, count 3, not on this roster',
			'1SG Moreno, Ana, not on this roster'
		]);
		await fireEvent.click(within(dialog).getByRole('option', { name: /Moreno, Ana/ }));
		expect(onAssign).toHaveBeenCalledWith('p-moreno');
	});
});
