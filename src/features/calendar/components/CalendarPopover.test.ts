// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import CalendarPopover from './CalendarPopover.svelte';
import type { AvailabilityEntry, StatusType } from '$features/calendar/contracts';
import type { CalendarPopover as CalendarPopoverState } from '$features/calendar/contexts/CalendarPageContext.svelte';
import type { Personnel } from '$features/personnel/contracts';
import { buildAvailabilityTracks } from '$features/calendar/utils/availabilityTracks';

afterEach(() => {
	cleanup();
	document.body.innerHTML = '';
});

const okafor: Personnel = {
	id: 'okafor',
	firstName: 'Daniel',
	lastName: 'Okafor',
	rank: 'SGT',
	groupId: 'alpha',
	groupName: 'Alpha',
	clinicRole: '',
	mos: '68W'
};

const status = (id: string, name: string, sortOrder: number): StatusType => ({
	id,
	name,
	color: '#16a34a',
	textColor: '#ffffff',
	shortLabel: null,
	rosterEffect: 'A',
	sortOrder,
	archivedAt: null
});
const STATUSES = [status('leave', 'Leave', 0), status('sick', 'Sick', 1), status('tdy', 'TDY', 2)];

const leave: AvailabilityEntry = {
	id: 'entry-leave',
	personnelId: 'okafor',
	statusTypeId: 'leave',
	startDate: '2026-10-20',
	endDate: '2026-10-23',
	note: 'Block leave'
};
const sick: AvailabilityEntry = { ...leave, id: 'entry-sick', statusTypeId: 'sick', note: null };

type PopoverWithoutAnchor = DistributiveOmit<Exclude<CalendarPopoverState, { kind: 'duty' }>, 'anchor'>;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

function renderPopover(popover: PopoverWithoutAnchor, options: { canEdit?: boolean } = {}) {
	const anchor = document.createElement('button');
	document.body.append(anchor);
	const onSave = vi.fn();
	const onEdit = vi.fn();
	const onOpenEntry = vi.fn();
	const onClose = vi.fn(() => view.unmount());
	const props = {
		popover: { ...popover, anchor } as Exclude<CalendarPopoverState, { kind: 'duty' }>,
		statusTypes: STATUSES,
		spans: buildAvailabilityTracks([leave, sick], STATUSES).spans('okafor'),
		canEdit: options.canEdit ?? true,
		anchorHasResizeGrips: true,
		saving: false,
		onSave,
		onEdit,
		onOpenEntry,
		onClose
	};
	const view = render(CalendarPopover, { props });
	return { anchor, onSave, onEdit, onOpenEntry, onClose };
}

describe('CalendarPopover quick-add', () => {
	const quickAdd = { kind: 'quick-add', person: okafor, startDate: '2026-10-26', endDate: '2026-10-28' } as const;

	it('creates the second status in store order for the dragged days when 2 is pressed', async () => {
		const { onSave } = renderPopover(quickAdd);

		const dialog = await screen.findByRole('dialog', { name: 'Add status, Mon 26 – Wed 28 Oct' });
		await fireEvent.keyDown(dialog, { key: '2' });

		expect(onSave.mock.calls).toEqual([
			[
				{
					kind: 'create',
					record: {
						personnelId: 'okafor',
						statusTypeId: 'sick',
						startDate: '2026-10-26',
						endDate: '2026-10-28',
						note: null
					}
				}
			]
		]);
		expect(screen.queryByRole('dialog')).toBeNull();
	});
});

describe('CalendarPopover entry', () => {
	const entry = { kind: 'entry', person: okafor, entryId: 'entry-leave' } as const;

	it('shows the entry and removes it only after the inline confirmation', async () => {
		const { onSave } = renderPopover(entry);

		const dialog = await screen.findByRole('dialog', { name: 'Leave, SGT Okafor' });
		expect(within(dialog).getByText('Tue 20 – Fri 23 Oct · 4 days')).toBeTruthy();
		expect(within(dialog).getByText('Block leave')).toBeTruthy();

		await fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
		expect(onSave).not.toHaveBeenCalled();
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));

		expect(onSave.mock.calls).toEqual([[{ kind: 'remove', entry: leave }]]);
	});

	it('shows a view-only member the entry without actions', async () => {
		renderPopover(entry, { canEdit: false });

		const dialog = await screen.findByRole('dialog', { name: 'Leave, SGT Okafor' });
		expect(within(dialog).getByText('Tue 20 – Fri 23 Oct · 4 days')).toBeTruthy();
		expect(within(dialog).queryByRole('button', { name: 'Edit details' })).toBeNull();
		expect(within(dialog).queryByRole('button', { name: 'Remove' })).toBeNull();
	});
});
