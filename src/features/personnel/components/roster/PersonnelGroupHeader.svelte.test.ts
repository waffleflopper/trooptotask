// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GroupHeaderContext } from '$lib/components/ui/data-table';
import type { PersonnelPageContext } from '../../contexts/PersonnelPageContext.svelte';
import type { Personnel } from '../../personnel.types';
import type { SummaryState } from '../../rosterSignals';
import type { CheckState } from './rosterSelection.svelte';
import PersonnelGroupHeader from './PersonnelGroupHeader.svelte';

afterEach(cleanup);

const leave = { id: 'leave', name: 'Leave', color: '#c08a2b', textColor: '#000', sortOrder: 0 };

function ready(overrides: {
	presence?: 'withheld' | { present: number; away?: number };
	attention?: 'withheld' | { people: number; worst: 'red' | 'amber' | null };
}): SummaryState {
	const presence = overrides.presence ?? { present: 3, away: 1 };
	return {
		kind: 'ready',
		value: {
			people: 4,
			presence:
				presence === 'withheld'
					? { kind: 'withheld' }
					: {
							kind: 'known',
							value: {
								statusRead: presence.present + (presence.away ?? 0),
								present: presence.present,
								byStatus: presence.away ? [{ type: leave, count: presence.away }] : []
							}
						},
			attention:
				overrides.attention === 'withheld'
					? { kind: 'withheld' }
					: { kind: 'known', value: overrides.attention ?? { people: 2, worst: 'red' } },
			chips: []
		}
	};
}

function mount(
	summary: SummaryState,
	options: {
		canManageGroups?: boolean;
		unassigned?: boolean;
		collapsed?: boolean;
		pinned?: boolean;
		selection?: CheckState | null;
		canNote?: boolean;
		canPin?: boolean;
	} = {}
) {
	const openGroupEditor = vi.fn();
	const onTogglePin = vi.fn();
	const toggle = vi.fn();
	const select = vi.fn();
	const onNoteToEveryone = vi.fn();
	const ctx = {
		summarizeSignals: () => summary,
		canManageGroups: options.canManageGroups ?? true,
		openGroupEditor
	} as unknown as PersonnelPageContext;
	const unassigned = options.unassigned ?? false;
	const group: GroupHeaderContext = {
		key: unassigned ? '' : 'group-alpha',
		label: unassigned ? 'Unassigned' : 'Alpha',
		count: 4,
		collapsed: options.collapsed ?? false,
		toggle
	};
	render(PersonnelGroupHeader, {
		props: {
			group,
			people: Array.from({ length: 4 }, (_, index) => ({ id: `person-${index}` }) as Personnel),
			ctx,
			pinned: options.pinned ?? false,
			unassigned,
			onTogglePin: (options.canPin ?? true) ? onTogglePin : null,
			selection: options.selection ? { state: options.selection, set: select } : null,
			onNoteToEveryone: options.canNote ? onNoteToEveryone : null
		}
	});
	return { openGroupEditor, onTogglePin, toggle, select, onNoteToEveryone };
}

describe('PersonnelGroupHeader', () => {
	it('shows no counts while the signals load and none when they failed', () => {
		const { unmount } = render(PersonnelGroupHeader, {
			props: {
				group: { key: 'group-alpha', label: 'Alpha', count: 4, collapsed: false, toggle: vi.fn() },
				people: [],
				ctx: { summarizeSignals: () => ({ kind: 'pending' }) } as unknown as PersonnelPageContext,
				pinned: false,
				unassigned: false,
				onTogglePin: vi.fn(),
				selection: null,
				onNoteToEveryone: null
			}
		});
		expect(screen.queryByText(/present/)).toBeNull();
		expect(screen.queryByText(/attention/)).toBeNull();
		unmount();
		cleanup();

		mount({ kind: 'failed' });
		expect(screen.queryByRole('img')).toBeNull();
		expect(screen.queryByText(/present/)).toBeNull();
		expect(screen.queryByText(/attention/)).toBeNull();
		expect(screen.getByRole('button', { name: 'Collapse Alpha' })).toBeTruthy();
	});

	it('hides Rename and Add people from a viewer who cannot manage Groups', async () => {
		mount(ready({}), { canManageGroups: false });

		await fireEvent.keyDown(screen.getByRole('button', { name: 'Group actions for Alpha' }), { key: 'Enter' });
		await screen.findByRole('menuitem', { name: 'Pin' });

		expect(screen.queryByRole('menuitem', { name: 'Rename' })).toBeNull();
		expect(screen.queryByRole('menuitem', { name: 'Add people' })).toBeNull();
	});
});
