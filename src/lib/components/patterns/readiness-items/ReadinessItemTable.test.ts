// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { ReadinessItemTable, type ReadinessItemRow } from './index.js';

afterEach(() => {
	cleanup();
});

function row(id: string, status: ReadinessItemRow['status'], expiresOn: string | null): ReadinessItemRow {
	return { id, status, name: `Item ${id}`, detail: `${id} detail`, recordedOn: '2025-10-27', expiresOn };
}

const rows = [
	row('cpr', 'expired', '2026-09-24'),
	row('sharp', 'missing', null),
	row('m4', 'expiring', '2026-10-27'),
	...['a', 'b', 'c', 'd', 'e', 'f'].map((id, index) => row(id, 'current', `2027-0${index + 1}-01`))
];

describe('patterns/readiness-items', () => {
	it('counts expiring and current items as ready and expired or missing ones as not', () => {
		render(ReadinessItemTable, {
			props: {
				eyebrow: 'Training',
				note: 'Expiring still counts as ready',
				itemLabel: 'Training type',
				recordedLabel: 'Completed',
				rows,
				currentPreview: 4,
				emptyMessage: 'Nothing required.',
				onOpen: () => {}
			}
		});

		expect(screen.getByText('7 of 9 ready')).toBeTruthy();
	});
});
