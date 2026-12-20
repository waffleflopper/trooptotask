// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import type { ComponentProps } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Group } from '$features/personnel/contracts';
import type { Personnel } from '../personnel.types';
import type { RosterStatusDot } from '../rosterSignals';
import GroupEditor from './GroupEditor.svelte';

const groups: Group[] = [
	{ id: 'g-hq', name: 'HQ', sortOrder: 0, parentId: null, depth: 1 as const },
	{ id: 'g-2', name: '2nd Platoon', sortOrder: 1, parentId: null, depth: 1 as const },
	{ id: 'g-2-sq1', name: '1st Squad', sortOrder: 0, parentId: 'g-2', depth: 2 as const },
	{ id: 'g-empty', name: 'Empty', sortOrder: 2, parentId: null, depth: 1 as const }
];

function person(id: string, rank: string, lastName: string, groupId: string | null, clinicRole = ''): Personnel {
	return {
		id,
		rank,
		lastName,
		firstName: 'Pat',
		mos: '',
		clinicRole,
		groupId,
		groupName: groups.find((group) => group.id === groupId)?.name ?? ''
	} as Personnel;
}

const people = [
	person('p-alvarez', 'SSG', 'Alvarez', 'g-2', 'Squad leader'),
	person('p-banks', 'PFC', 'Banks', 'g-2'),
	person('p-okafor', 'SGT', 'Okafor', 'g-hq'),
	person('p-ruiz', 'SPC', 'Ruiz', null),
	person('p-diaz', 'SPC', 'Diaz', 'g-2-sq1')
];

const statuses: Record<string, RosterStatusDot> = {
	'p-alvarez': { kind: 'present' },
	'p-banks': { kind: 'away', type: { id: 'leave', name: 'Leave', color: '#c80' } as never },
	'p-okafor': { kind: 'skeleton' },
	'p-ruiz': { kind: 'none' },
	'p-diaz': { kind: 'present' }
};

function renderEditor(overrides: Partial<ComponentProps<typeof GroupEditor>> = {}) {
	const props = {
		groups,
		people,
		pinnedGroupIds: ['g-2'],
		initialSelection: 'g-2',
		todayStatus: (p: Personnel) => statuses[p.id],
		canMovePerson: () => true,
		canMoveTo: () => true,
		commands: {
			add: vi.fn(async (name: string, parentId: string | null) => ({
				id: 'g-new',
				name,
				sortOrder: 3,
				parentId,
				depth: 1 as const
			})),
			rename: vi.fn(async () => {}),
			move: vi.fn(async () => {}),
			reorder: vi.fn(async () => ({ status: 'saved' as const })),
			remove: vi.fn(async () => {}),
			archivedMemberCount: vi.fn(async () => 0)
		},
		onTogglePin: vi.fn(async () => true),
		onMove: vi.fn(async (ids: string[], groupId: string | null) => ({
			groupId,
			movedIds: ids,
			unavailableIds: [],
			previousGroupIds: new Map()
		})),
		onClose: vi.fn(),
		...overrides
	};
	render(GroupEditor, { props });
	return props;
}

const choice = (name: string | RegExp) => screen.getByRole('treeitem', { name });

const shownChoices = (...names: string[]) => {
	expect(screen.getAllByRole('treeitem')).toEqual(names.map(choice));
	return names.map((name) => choice(name).getAttribute('aria-disabled') === 'true');
};

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe('GroupEditor', () => {
	it('moves checked members in one write and says who could not be moved', async () => {
		const onMove = vi.fn(async (_ids: string[], groupId: string | null) => ({
			groupId,
			movedIds: ['p-alvarez'],
			unavailableIds: ['p-banks'],
			previousGroupIds: new Map()
		}));
		renderEditor({ onMove });

		await fireEvent.click(screen.getByRole('checkbox', { name: 'Select all members of 2nd Platoon' }));
		expect(screen.getByRole('toolbar', { name: 'Selected members' }).textContent).toContain('2 selected');
		await fireEvent.click(screen.getByRole('button', { name: 'Remove from Group' }));

		expect(onMove).toHaveBeenCalledWith(['p-alvarez', 'p-banks'], null);
		expect(
			await screen.findByText('1 person was not moved. They were archived or are no longer on the roster.')
		).toBeTruthy();
		expect(screen.queryByRole('toolbar', { name: 'Selected members' })).toBeNull();
	});

	it('moves checked members to any level of the tree or to Unassigned', async () => {
		const { onMove } = renderEditor();

		await fireEvent.click(screen.getByRole('checkbox', { name: 'Select PFC Banks, Pat' }));
		await fireEvent.click(screen.getByRole('button', { name: /^Move selected members to:/ }));
		const search = await screen.findByRole('combobox', { name: 'Search Groups' });

		expect(shownChoices('HQ', '2nd Platoon', 'Empty', 'Unassigned')).toEqual([false, true, false, false]);
		await fireEvent.input(search, { target: { value: 'squad' } });
		await fireEvent.click(choice(/1st Squad/));
		await waitFor(() => expect(onMove).toHaveBeenCalledWith(['p-banks'], 'g-2-sq1'));
	});

	it('keeps checked members when the dialog is dismissed, and still closes from Done', async () => {
		const { onClose } = renderEditor();
		const banks = screen.getByRole('checkbox', { name: 'Select PFC Banks, Pat' });

		await fireEvent.click(banks);
		await fireEvent.keyDown(banks, { key: 'Escape' });
		expect(onClose).not.toHaveBeenCalled();
		expect(banks.getAttribute('aria-checked')).toBe('true');

		await fireEvent.click(banks);
		await fireEvent.keyDown(banks, { key: 'Escape' });
		expect(onClose).toHaveBeenCalledOnce();

		await fireEvent.click(banks);
		await fireEvent.click(screen.getByRole('button', { name: 'Done' }));
		expect(onClose).toHaveBeenCalledTimes(2);
	});

	it('moves a person picked from Add people into the selected Group', async () => {
		const { onMove } = renderEditor();

		await fireEvent.click(screen.getByRole('button', { name: 'Add people to 2nd Platoon' }));
		const listbox = await screen.findByRole('listbox');

		await fireEvent.click(within(listbox).getByRole('option', { name: /Ruiz/ }));
		await waitFor(() => expect(onMove).toHaveBeenCalledWith(['p-ruiz'], 'g-2'));
	});
});
