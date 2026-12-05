// @vitest-environment happy-dom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import DailyAssignmentModal from './DailyAssignmentModal.svelte';
import type { Personnel } from '$features/personnel/contracts';
import type { AssignmentType, StatusType } from '$features/calendar/contracts';
import { indexDutyAvailability } from '$features/calendar/utils/dutyReadModel';

afterEach(cleanup);

it('shows Group names while submitting stable Group IDs, including after a rename', async () => {
	const onSetAssignment = vi.fn();
	const props = {
		date: new Date(2026, 8, 19),
		assignmentTypes: [
			{
				id: 'group-duty',
				name: 'Group Duty',
				shortName: 'GD',
				assignTo: 'group',
				color: '#123456',
				poolRules: null,
				weekendMode: 'same',
				excusals: [],
				showOnCalendar: true,
				sortOrder: 0
			}
		] as AssignmentType[],
		assignments: [{ id: 'saved', date: '2026-09-19', assignmentTypeId: 'group-duty', assigneeId: 'group-alpha' }],
		personnelByGroup: [],
		groups: [
			{ id: 'group-alpha', name: 'Alpha Renamed', sortOrder: 0, parentId: null, depth: 1 as const },
			{ id: 'group-bravo', name: 'Bravo', sortOrder: 1, parentId: null, depth: 1 as const }
		],
		availabilityByPerson: new Map(),
		statusTypes: [],
		onSetAssignment,
		onRemoveAssignment: vi.fn(),
		onClose: vi.fn()
	};
	render(DailyAssignmentModal, { props });
	const picker = screen.getByRole('button', { name: /^Set Group Duty group/ });
	expect(picker.textContent).toContain('Alpha Renamed');
	await fireEvent.click(picker);
	await fireEvent.click(screen.getByRole('treeitem', { name: /Bravo/ }));
	expect(onSetAssignment).toHaveBeenCalledWith('2026-09-19', 'group-duty', 'group-bravo');
});

describe('DailyAssignmentModal: choosing someone who is unavailable that day', () => {
	const type: AssignmentType = {
		id: 'type-1',
		name: 'Charge of Quarters',
		shortName: 'CQ',
		assignTo: 'personnel',
		color: '#2563eb',
		poolRules: null,
		weekendMode: 'same',
		excusals: [],
		showOnCalendar: false,
		sortOrder: 0
	};
	const person = (id: string, lastName: string): Personnel => ({
		id,
		firstName: 'Alex',
		lastName,
		rank: 'SGT',
		groupId: 'group-1',
		groupName: 'Alpha',
		clinicRole: '',
		mos: '11B'
	});
	const leave: StatusType = {
		id: 'leave',
		name: 'Leave',
		color: '#2563eb',
		textColor: '#ffffff',
		shortLabel: 'L',
		sortOrder: 0,
		rosterEffect: 'A',
		archivedAt: null
	};
	const availabilityByPerson = indexDutyAvailability([
		{ id: 'e-1', personnelId: 'person-1', statusTypeId: 'leave', startDate: '2026-04-05', endDate: '2026-04-07' },
		{ id: 'e-2', personnelId: 'person-2', statusTypeId: 'leave', startDate: '2026-04-08', endDate: '2026-04-08' }
	]);

	function open(assigneeId?: string) {
		const onSetAssignment = vi.fn(async () => true);
		render(DailyAssignmentModal, {
			props: {
				date: new Date(2026, 3, 6),
				assignmentTypes: [type],
				assignments: assigneeId ? [{ id: 'a-1', date: '2026-04-06', assignmentTypeId: 'type-1', assigneeId }] : [],
				personnelByGroup: [{ group: 'Alpha', personnel: [person('person-1', 'Smith'), person('person-2', 'Taylor')] }],
				groups: [],
				availabilityByPerson,
				statusTypes: [leave],
				onSetAssignment,
				onRemoveAssignment: vi.fn(),
				onClose: vi.fn()
			}
		});
		return { onSetAssignment };
	}
	const trigger = () => screen.getByRole('button', { name: 'Set Charge of Quarters assignee' });

	it('asks first, and assigns only after Assign anyway', async () => {
		const { onSetAssignment } = open();
		await fireEvent.click(trigger());
		await fireEvent.click(screen.getByRole('option', { name: /Smith/ }));

		const confirm = await screen.findByRole('alertdialog');
		expect(confirm.textContent).toContain('SGT Smith, Alex is unavailable: Leave 5–7 Apr');
		expect(onSetAssignment).not.toHaveBeenCalled();
		await fireEvent.click(within(confirm).getByRole('button', { name: 'Assign anyway' }));

		expect(onSetAssignment).toHaveBeenCalledExactlyOnceWith('2026-04-06', 'type-1', 'person-1');
		await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
	});
});
