// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { CatalogUsageView } from '$lib/stores/core/catalogUsage.svelte';
import type { CatalogUsage } from '$lib/stores/core/catalogArchive';
import { ArchivedTypes } from '.';

afterEach(cleanup);

const types = [
	{ id: 'used', name: 'CPR', archivedAt: '2030-01-02T03:04:05Z' },
	{ id: 'unused', name: 'SHARP', archivedAt: '2030-02-03T04:05:06Z' }
];

function mount(
	options: {
		load?: () => Promise<CatalogUsage>;
		onRestore?: (id: string) => Promise<void>;
		onDelete?: (id: string) => void;
	} = {}
) {
	const usage = new CatalogUsageView(() => 'org-1', options.load ?? (async () => ({ used: 1, unused: 0 })));
	const onRestore = options.onRestore ?? vi.fn(async () => {});
	const onDelete = options.onDelete ?? vi.fn();
	render(ArchivedTypes, {
		props: {
			title: 'Archived training types',
			types,
			usage,
			recordNoun: { one: 'record', many: 'records' },
			onOpen: () => void usage.load(),
			onRestore,
			onDelete
		}
	});
	return { usage, onRestore, onDelete };
}

const open = () => fireEvent.click(screen.getByRole('button', { name: /^Archived training types/ }));
const rowOf = (name: string) => screen.getByRole('button', { name: `Restore ${name}` }).closest('li') as HTMLElement;

describe('ArchivedTypes', () => {
	it('loads the counts when opened and offers Delete only to a type with none', async () => {
		const { usage } = mount();

		await open();
		await waitFor(() => expect(usage.status).toBe('ready'));

		expect(rowOf('CPR').textContent).toContain('1 record');
		expect(within(rowOf('CPR')).queryByRole('button', { name: 'Delete CPR' })).toBeNull();
		expect(rowOf('SHARP').textContent).toContain('0 records');
		expect(within(rowOf('SHARP')).getByRole('button', { name: 'Delete SHARP' })).toBeTruthy();
	});

	it('hands the id of the type to delete to its owner', async () => {
		const { onDelete } = mount();

		await open();
		await fireEvent.click(await screen.findByRole('button', { name: 'Delete SHARP' }));

		expect(onDelete).toHaveBeenCalledExactlyOnceWith('unused');
	});
});
