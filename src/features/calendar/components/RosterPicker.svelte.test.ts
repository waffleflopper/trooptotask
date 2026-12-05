// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { useDataTableSelection } from '$lib/components/ui/data-table';
import type { Personnel } from '$features/personnel/contracts';
import type { DataTableSelectionState } from '$lib/components/ui/data-table';
import type { AvailabilityEntry, StatusType } from '$features/calendar/contracts';
import { classifyBulkAddOverlaps } from '$features/calendar/utils/availabilityMutation';
import { projectBulkRosterAvailability } from '$features/calendar/utils/bulkRosterAvailability';
import RosterPicker from './RosterPicker.svelte';

function personnel(overrides: Partial<Personnel>): Personnel {
	return {
		id: 'p1',
		rank: 'SGT',
		lastName: 'Able',
		firstName: 'Ann',
		mos: '11B',
		clinicRole: '',
		groupId: 'group-1',
		groupName: 'Alpha',
		...overrides
	};
}

describe('RosterPicker', () => {
	afterEach(() => {
		cleanup();
		vi.unstubAllGlobals();
	});

	it('selects only the people of the Group whose checkbox is operated when two Groups share a name', async () => {
		const bands = [
			{ groupId: 'group-1', group: 'Alpha', personnel: [personnel({ id: 'p1', lastName: 'Able' })] },
			{
				groupId: 'group-7',
				group: 'Alpha',
				personnel: [personnel({ id: 'p7', lastName: 'Zulu', groupId: 'group-7' })]
			}
		];
		const selection = useDataTableSelection<Personnel>({
			rows: () => bands.flatMap((band) => band.personnel),
			rowKey: (person) => person.id
		});
		render(RosterPicker, { props: { personnelByGroup: bands, selection } });

		await fireEvent.click(screen.getAllByRole('checkbox', { name: 'Select Alpha group' })[1]);

		expect([...selection.selectedKeys]).toEqual(['p7']);
	});
});

describe('RosterPicker with availability', () => {
	afterEach(cleanup);

	const statusTypes: StatusType[] = ['leave', 'sick'].map((id, sortOrder) => ({
		id,
		name: id === 'leave' ? 'Leave' : 'Sick',
		color: '#48bb78',
		textColor: '#ffffff',
		shortLabel: null,
		archivedAt: null,
		rosterEffect: 'A',
		sortOrder
	}));
	const able = personnel({ id: 'able', lastName: 'Able', firstName: 'Ann' });
	const baker = personnel({ id: 'baker', lastName: 'Baker', firstName: 'Bo' });
	const cole = personnel({ id: 'cole', lastName: 'Cole', firstName: 'Cy' });
	const eve = personnel({ id: 'eve', lastName: 'Eve', firstName: 'Ed' });
	const dale = personnel({ id: 'dale', lastName: 'Dale', firstName: 'Di', groupId: 'g2', groupName: 'Bravo' });
	const roster = [
		{ groupId: 'group-1', group: 'Alpha', personnel: [able, baker, cole, eve] },
		{ groupId: 'g2', group: 'Bravo', personnel: [dale] }
	];
	const entries: AvailabilityEntry[] = [
		{
			id: 'e1',
			personnelId: 'baker',
			statusTypeId: 'sick',
			startDate: '2026-10-26',
			endDate: '2026-10-26',
			note: null
		},
		{
			id: 'e2',
			personnelId: 'cole',
			statusTypeId: 'leave',
			startDate: '2026-10-28',
			endDate: '2026-10-31',
			note: null
		},
		{ id: 'e3', personnelId: 'dale', statusTypeId: 'leave', startDate: '2026-10-20', endDate: '2026-10-26', note: null }
	];

	function renderPicker() {
		const range = { rangeStart: '2026-10-26', rangeEnd: '2026-10-28' };
		const overlaps = classifyBulkAddOverlaps({ entries, statusTypeId: 'leave', range });
		const availability = projectBulkRosterAvailability({ overlaps, statusTypes, range });
		const people = roster.flatMap((group) => group.personnel);
		const selection = useDataTableSelection<Personnel>({ rows: () => people, rowKey: (person) => person.id });
		render(RosterPicker, { props: { personnelByGroup: roster, selection, availability } });
		return selection;
	}

	const selected = (selection: DataTableSelectionState<Personnel>) => [...selection.selectedKeys].sort();

	it('refuses a blocked person on the checkbox, the row click and the group toggle', async () => {
		const selection = renderPicker();
		const checkbox = screen.getByRole('checkbox', { name: 'Select SGT Cole, Cy' }) as HTMLButtonElement;

		expect(checkbox.disabled).toBe(true);
		await fireEvent.click(screen.getByText('Cole, Cy'));
		expect(selected(selection)).toEqual([]);

		await fireEvent.click(screen.getByRole('checkbox', { name: 'Select Alpha group' }));
		expect(selected(selection)).toEqual(['able', 'baker', 'eve']);
		expect(screen.getByRole('checkbox', { name: 'Select Alpha group' }).getAttribute('aria-checked')).toBe('true');
	});
});
