// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/svelte';
import Da6Page from './Da6Page.svelte';
import { closeForm, da6Segment, simulateRoster } from '../../roster/rosterEngine';
import { storedR4, swapExample } from '../../roster/rosterFixtures.test-support';
import type { Da6View } from '../../utils/da6View';

const { gotoMock } = vi.hoisted(() => ({ gotoMock: vi.fn() }));
vi.mock('$app/navigation', () => ({ goto: gotoMock }));

const STAFF_DUTY = { id: 'staff-duty', name: 'Staff Duty', shortName: 'SD' };
const r4: Da6View = {
	rosters: [STAFF_DUTY, { id: 'cq', name: 'Charge of Quarters', shortName: 'CQ' }],
	roster: STAFF_DUTY,
	month: '2026-10',
	today: '2026-10-16',
	sheets: [{ formId: 'r4', from: '2026-10-01', to: null, segment: da6Segment(simulateRoster(storedR4()), '2026-10')! }]
};

function renderR4(view: Da6View | null = r4) {
	return render(Da6Page, {
		orgName: 'C Co, 526th BSB',
		orgUrlSegment: 'c-co',
		typeId: 'staff-duty',
		month: '2026-10',
		back: { href: '/org/c-co/calendar/assignments', label: 'Back to planner' },
		view
	});
}

function rowCells(lastName: string, from: number, through: number): string[] {
	const row = screen.getByRole('rowheader', { name: lastName }).closest('tr')!;
	return within(row)
		.getAllByRole('cell')
		.slice(from - 1, through)
		.map((cell) => cell.querySelector('[aria-hidden="true"]')?.textContent?.trim() ?? '');
}

afterEach(() => {
	cleanup();
	gotoMock.mockReset();
});

describe('DA 6 for the R4 fixture', () => {
	it('shows the same numbers, codes and pulled duty as the paper form', () => {
		renderR4();

		expect(rowCells('Ortiz', 11, 17)).toEqual(['12', 'A', 'A', 'A', 'A', 'A', '13']);
		expect(rowCells('Patel', 6, 9)).toEqual(['4', 'D5', 'D6', '7']);
		expect(rowCells('Grant', 1, 3)).toEqual(['13', '1', '2']);
		expect(rowCells('Okafor', 19, 24)).toEqual(['12', 'A', 'A', 'A', 'A', '13']);
		expect(screen.getAllByRole('rowheader').filter((header) => header.textContent?.trim() === 'Moreno')).toHaveLength(
			0
		);
	});
});

describe('DA 6 with a duty swap', () => {
	const view = (sheets: Da6View['sheets']): Da6View => ({ ...r4, roster: STAFF_DUTY, sheets });
	const remark = 'SPC Kim and SPC Patel exchanged 12 and 19 Oct. Numbers as published.';

	it('keeps the swap in the remarks of a closed form', () => {
		const closed = closeForm(swapExample(true), '2026-10-20').segments[0];
		renderR4(view([{ formId: 'closed', from: '2026-10-12', to: '2026-10-20', segment: closed }]));

		expect(screen.getByText(`(1) ${remark}`)).toBeTruthy();
	});
});
