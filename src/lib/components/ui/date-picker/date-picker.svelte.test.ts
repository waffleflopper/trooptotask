// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import DatePicker from './date-picker.svelte';

afterEach(cleanup);

async function repickSelectedDay(props: { allowDeselect?: boolean } = {}) {
	const onValueChange = vi.fn();
	render(DatePicker, { props: { value: '2026-11-11', 'aria-label': 'Start Date', onValueChange, ...props } });
	await fireEvent.click(screen.getByRole('button', { name: 'Start Date' }));
	const selected = await screen.findByRole('gridcell', { selected: true });
	expect(selected).toHaveTextContent('11');
	await fireEvent.click(within(selected).getByText('11'));
	return onValueChange;
}

describe('DatePicker', () => {
	it('keeps the date when the selected day is picked again', async () => {
		const onValueChange = await repickSelectedDay();

		expect(onValueChange).not.toHaveBeenCalled();
		expect(screen.getByRole('button', { name: 'Start Date' })).toHaveTextContent('Nov 11, 2026');
		await waitFor(() => expect(screen.queryByRole('grid')).not.toBeInTheDocument());
	});

	it('clears an optional date when the selected day is picked again with allowDeselect', async () => {
		const onValueChange = await repickSelectedDay({ allowDeselect: true });

		expect(onValueChange).toHaveBeenCalledWith('');
		expect(screen.getByRole('button', { name: 'Start Date' })).toHaveTextContent('Select date');
	});
});
