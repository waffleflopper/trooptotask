// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'svelte';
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
		onClear?: () => Promise<boolean>;
		counts?: ComponentProps<typeof DutyPicker>['counts'];
	} = {}
) {
	const anchor = document.createElement('button');
	anchor.textContent = '+';
	document.body.append(anchor);
	const onAssign = vi.fn(props.onAssign ?? (async () => true));
	const onClear = props.onClear && vi.fn(props.onClear);
	const onClose = vi.fn(() => view.unmount());
	const view = render(DutyPicker, {
		props: {
			typeName: 'Staff Duty',
			assignTo: props.assignTo ?? 'personnel',
			date: new Date(2026, 9, 27),
			anchor,
			options: props.options ?? OPTIONS,
			counts: props.counts,
			onAssign,
			onClear,
			onClose
		}
	});
	return { anchor, onAssign, onClear, onClose };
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

	it('offers Clear assignment only when the caller can clear, and closes after it succeeds', async () => {
		const withoutClear = renderPicker();
		await screen.findByRole('dialog');
		expect(screen.queryByRole('button', { name: 'Clear assignment' })).toBeNull();
		withoutClear.onClose();
		cleanup();

		const { onClear } = renderPicker({ onClear: async () => true });
		await fireEvent.click(await screen.findByRole('button', { name: 'Clear assignment' }));

		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		expect(onClear).toHaveBeenCalledTimes(1);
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

	it("says before saving whether a day before the roster's DA 6 counts, and when the DA 6 starts now", async () => {
		const description = async () => {
			const dialog = await screen.findByRole('dialog', { name: 'Staff Duty, Tue 27 Oct' });
			return document.getElementById(dialog.getAttribute('aria-describedby')!)!.textContent!;
		};

		renderPicker({
			counts: { status: 'ready', onRetry: vi.fn(), before: { saving: 'counts', formStartsOn: '2026-10-30' } }
		});
		expect(await description()).toMatch(/^\s*Counts\..*Fri 30 Oct/s);
		cleanup();

		renderPicker({
			counts: { status: 'ready', onRetry: vi.fn(), before: { saving: 'ignored', formStartsOn: '2026-10-30' } }
		});
		expect(await description()).toMatch(/Not counted, before this roster's DA 6 \(starts Fri 30 Oct\)/);
	});
});
