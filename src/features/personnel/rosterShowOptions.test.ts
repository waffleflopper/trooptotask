import { describe, expect, it } from 'vitest';
import { parseRosterFilter, serializeRosterFilter } from './rosterFilter';
import { ROSTER_SHOW_EVERYONE, rosterFilterOfChoice, rosterShowOptions } from './rosterShowOptions';
import type { RosterFilter, RosterStatusType, SummaryState } from './rosterSignals';

const leave: RosterStatusType = { id: 'leave-1', name: 'Leave', color: '#000', textColor: '#fff', sortOrder: 1 };

const ready = (chips: { chip: 'expired' | 'follow-ups'; people: number }[], present = 440): SummaryState => ({
	kind: 'ready',
	value: {
		people: 504,
		presence: { kind: 'known', value: { statusRead: 504, present, byStatus: [{ type: leave, count: 12 }] } },
		attention: { kind: 'withheld' },
		chips
	}
});

const input = (overrides: Partial<Parameters<typeof rosterShowOptions>[0]> = {}) => ({
	activeCount: 504,
	summary: ready([{ chip: 'expired', people: 7 }]),
	filter: null,
	statusTypes: [leave],
	canViewAvailability: true,
	expectedChipCount: 1,
	...overrides
});

describe('rosterShowOptions', () => {
	it('lists everyone, who is present, each status and each chip, with the counts the strip and chips show', () => {
		expect(rosterShowOptions(input())?.map(({ label }) => label)).toEqual([
			'Everyone 504',
			'Present 440',
			'Leave 12',
			'Expired or missing 7'
		]);
	});

	it('gives every choice the value the address parameter holds for that filter, so a choice round-trips', () => {
		const options = rosterShowOptions(input()) ?? [];
		expect(options[0].value).toBe(ROSTER_SHOW_EVERYONE);
		expect(rosterFilterOfChoice(ROSTER_SHOW_EVERYONE)).toBeNull();
		for (const { value } of options.slice(1)) {
			const filter = rosterFilterOfChoice(value);
			expect(filter).not.toBeNull();
			expect(serializeRosterFilter(filter as RosterFilter)).toBe(value);
			expect(parseRosterFilter(value)).toEqual(filter);
		}
	});

	it('disables a choice nobody matches, unless it is the one in force', () => {
		const summary = ready([{ chip: 'follow-ups', people: 0 }]);
		const idle = rosterShowOptions(input({ summary }))?.find(({ label }) => label.startsWith('Overdue'));
		expect(idle?.disabled).toBe(true);

		const active = rosterShowOptions(input({ summary, filter: { kind: 'chip', chip: 'follow-ups' } }))?.find(
			({ label }) => label.startsWith('Overdue')
		);
		expect(active?.disabled).toBe(false);
	});

	it('leaves out the present count and statuses from someone who cannot see availability', () => {
		const labels = rosterShowOptions(input({ canViewAvailability: false }))?.map(({ label }) => label);
		expect(labels).toEqual(['Everyone 504', 'Expired or missing 7']);
	});

	it('is just Everyone while the counts load, so the menu has its width before they arrive', () => {
		expect(rosterShowOptions(input({ summary: { kind: 'pending' } }))).toEqual([
			{ value: ROSTER_SHOW_EVERYONE, label: 'Everyone 504' }
		]);
	});

	it('keeps a filter from the address in the list before its count has arrived', () => {
		const options = rosterShowOptions(input({ summary: { kind: 'pending' }, filter: { kind: 'present' } }));
		expect(options?.map(({ label }) => label)).toEqual(['Everyone 504', 'Present']);
	});

	it('is absent when there is nothing to choose between', () => {
		const summary: SummaryState = {
			kind: 'ready',
			value: { people: 3, presence: { kind: 'withheld' }, attention: { kind: 'withheld' }, chips: [] }
		};
		expect(rosterShowOptions(input({ summary, canViewAvailability: false, expectedChipCount: 0 }))).toBeNull();
	});
});
