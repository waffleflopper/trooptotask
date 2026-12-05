import '@testing-library/jest-dom/vitest';
// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
	AssignmentType,
	AvailabilityEntry,
	DailyAssignment,
	RosterFillPick,
	RosterFillPreview,
	RosterReplacement,
	RosterSwapOptions
} from '$features/calendar/contracts';
import type { RosterSwapOutcome } from '$features/calendar/stores/dailyAssignments.svelte';
import type { RosterDayRead } from '$features/calendar/contexts/PlannerRosterRead.svelte';
import type { RosterEntry, RosterView } from '$features/calendar/utils/plannerRosters';
import type { Personnel } from '$features/personnel/contracts';
import type { ComponentProps } from 'svelte';
import MonthlyAssignmentPlanner from './MonthlyAssignmentPlanner.svelte';
import { stubToolbarWidths } from '$lib/test-support/toolbarWidths';
import { toastStore } from '$lib/stores/toast.svelte';

const staffDuty: AssignmentType = {
	id: 'type-sd',
	name: 'Staff Duty',
	shortName: 'SD',
	assignTo: 'personnel',
	color: '#2563eb',
	poolRules: null,
	weekendMode: 'same',
	excusals: [{ personId: 'p-hale', reason: 'Excused', startsOn: '2026-01-01' }],
	showOnCalendar: true,
	sortOrder: 1
};

const person = (id: string, rank: string, lastName: string, firstName: string): Personnel => ({
	id,
	rank,
	lastName,
	firstName,
	mos: '',
	clinicRole: '',
	groupId: null,
	groupName: ''
});

const kim = person('p-kim', 'SGT', 'Kim', 'Jae-won');
const okafor = person('p-okafor', 'SGT', 'Okafor', 'Ife');
const hale = person('p-hale', 'SSG', 'Hale', 'Corey');
const reed = person('p-reed', 'PV2', 'Reed', 'Sam');

function duty(date: string, assignmentTypeId: string, assigneeId: string): DailyAssignment {
	return { id: `${date}-${assignmentTypeId}`, date, assignmentTypeId, assigneeId };
}

afterEach(cleanup);

function renderPlanner(
	props: {
		assignmentTypes?: AssignmentType[];
		assignments?: DailyAssignment[];
		personnel?: Personnel[];
		availabilityEntries?: AvailabilityEntry[];
		rangeStatus?: 'ready' | 'loading' | 'error';
		onSetAssignment?: (date: string, typeId: string, assigneeId: string) => Promise<boolean>;
		onSetAssignmentBatch?: (
			batch: { date: string; assignmentTypeId: string; assigneeId: string }[]
		) => Promise<boolean>;
		onRetry?: () => void;
		rosters?: Partial<NonNullable<ComponentProps<typeof MonthlyAssignmentPlanner>['rosters']>>;
		staleAssignments?: ComponentProps<typeof MonthlyAssignmentPlanner>['staleAssignments'];
		copySource?: ComponentProps<typeof MonthlyAssignmentPlanner>['copySource'];
	} = {}
) {
	const onSetAssignment = vi.fn(props.onSetAssignment ?? (async () => true));
	const onSetAssignmentBatch = vi.fn(props.onSetAssignmentBatch ?? (async () => true));
	const rosters = props.rosters && {
		da6Href: (typeId: string, month: string) => `/org/acme/calendar/rosters/${typeId}?month=${month}`,
		status: 'ready' as const,
		stale: false,
		views: new Map(),
		onRetry: vi.fn(),
		preview: vi.fn(async () => ({ picks: [], unfilled: [] })),
		fill: vi.fn(async () => 'saved' as const),
		replacement: vi.fn(async (): Promise<RosterReplacement> => {
			throw new Error('No replacement preview');
		}),
		replace: vi.fn(async () => 'saved' as const),
		swapOptions: vi.fn(async (): Promise<RosterSwapOptions> => {
			throw new Error('No swap options');
		}),
		swap: vi.fn(async (): Promise<RosterSwapOutcome> => ({ status: 'saved' })),
		undoSwap: vi.fn(async () => true),
		day: vi.fn(() => undefined),
		loadDay: vi.fn(),
		retryDay: vi.fn(),
		...props.rosters
	};
	const view = render(MonthlyAssignmentPlanner, {
		props: {
			currentDate: new Date(2026, 9, 1),
			rangeStatus: props.rangeStatus ?? 'ready',
			onRetry: props.onRetry ?? vi.fn(),
			assignmentTypes: props.assignmentTypes ?? [staffDuty],
			assignments: props.assignments ?? [],
			availabilityEntries: props.availabilityEntries ?? [],
			statusTypes: [
				{
					id: 'leave',
					name: 'Leave',
					color: '#0a0',
					textColor: '#fff',
					shortLabel: null,
					archivedAt: null,
					rosterEffect: 'A',
					sortOrder: 0
				},
				{
					id: 'appt',
					name: 'Appointment',
					color: '#a60',
					textColor: '#fff',
					shortLabel: null,
					archivedAt: null,
					rosterEffect: 'available',
					sortOrder: 1
				}
			],
			specialDays: [],
			personnelByGroup: [{ group: 'Alpha', personnel: props.personnel ?? [kim, okafor, hale] }],
			groups: [
				{ id: 'g-alpha', name: 'Alpha', sortOrder: 0, parentId: null, depth: 1 as const },
				{ id: 'g-bravo', name: 'Bravo', sortOrder: 1, parentId: null, depth: 1 as const }
			],
			copySource: props.copySource ?? { status: 'ready' as const, onRetry: vi.fn() },
			onSetAssignment,
			onSetAssignmentBatch,
			rosters,
			staleAssignments: props.staleAssignments
		}
	});
	return { onSetAssignment, onSetAssignmentBatch, rerender: view.rerender };
}

async function openColumnMenu(typeName = 'Staff Duty') {
	await fireEvent.click(screen.getByRole('button', { name: `${typeName} column actions` }));
	return screen.findByRole('dialog', { name: `Quick fill, ${typeName}` });
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date(2026, 9, 1));
});
afterEach(() => {
	vi.useRealTimers();
});

describe('MonthlyAssignmentPlanner Clear month', () => {
	async function startClear() {
		await openColumnMenu();
		await fireEvent.click(screen.getByRole('button', { name: 'Clear month' }));
		return screen.getByRole('alertdialog');
	}

	it('keeps the confirmation busy until the month clear settles and blocks the column menu meanwhile', async () => {
		let settle!: (saved: boolean) => void;
		const { onSetAssignmentBatch } = renderPlanner({
			onSetAssignmentBatch: () => new Promise<boolean>((resolve) => (settle = resolve))
		});
		const trigger = screen.getByRole('button', { name: 'Staff Duty column actions' }) as HTMLButtonElement;

		const confirmation = await startClear();
		await fireEvent.click(within(confirmation).getByRole('button', { name: 'Clear month' }));

		expect(onSetAssignmentBatch).toHaveBeenCalledTimes(1);
		const batch = onSetAssignmentBatch.mock.calls[0][0];
		expect(batch).toHaveLength(31);
		expect(batch[0]).toEqual({ date: '2026-10-01', assignmentTypeId: 'type-sd', assigneeId: '' });
		expect(batch[30]).toEqual({ date: '2026-10-31', assignmentTypeId: 'type-sd', assigneeId: '' });
		expect(screen.getByRole('alertdialog')).toBe(confirmation);
		expect(confirmation.getAttribute('aria-busy')).toBe('true');
		expect(trigger.disabled).toBe(true);

		settle(true);

		await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
		expect(trigger.disabled).toBe(false);
	});
});

describe('MonthlyAssignmentPlanner Quick fill', () => {
	async function chooseAssignee(label: RegExp) {
		const select = screen.getByRole('combobox', { name: 'Assignee' }) as HTMLSelectElement;
		const option = within(select).getByRole('option', { name: label }) as HTMLOptionElement;
		await fireEvent.change(select, { target: { value: option.value } });
	}

	it('fills only the open weekdays by default and reaches the occupied ones when Only open days is turned off', async () => {
		const { onSetAssignmentBatch } = renderPlanner({
			assignments: [duty('2026-10-01', 'type-sd', 'p-okafor'), duty('2026-10-02', 'type-sd', 'p-okafor')]
		});

		await openColumnMenu();
		await chooseAssignee(/Kim/);
		await fireEvent.click(screen.getByRole('button', { name: 'Fill 20 days' }));

		await waitFor(() => expect(onSetAssignmentBatch).toHaveBeenCalledTimes(1));
		const filled = onSetAssignmentBatch.mock.calls[0][0];
		expect(filled.map((write) => write.date).slice(0, 3)).toEqual(['2026-10-05', '2026-10-06', '2026-10-07']);
		expect(filled.every((write) => write.assigneeId === 'p-kim' && write.assignmentTypeId === 'type-sd')).toBe(true);

		await openColumnMenu();
		await chooseAssignee(/Kim/);
		await fireEvent.click(screen.getByRole('checkbox', { name: 'Only open days' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Fill 22 days' }));

		await waitFor(() => expect(onSetAssignmentBatch).toHaveBeenCalledTimes(2));
		expect(onSetAssignmentBatch.mock.calls[1][0].map((write) => write.date).slice(0, 2)).toEqual([
			'2026-10-01',
			'2026-10-02'
		]);
	});

	it('does not offer a person the duty exempts, and cannot apply until someone is chosen', async () => {
		renderPlanner();

		await openColumnMenu();
		const select = screen.getByRole('combobox', { name: 'Assignee' });

		expect(within(select).queryByRole('option', { name: /Hale/ })).toBeNull();
		expect(within(select).getByRole('option', { name: /Kim/ })).toBeTruthy();
		expect((screen.getByRole('button', { name: 'Fill 22 days' }) as HTMLButtonElement).disabled).toBe(true);
	});
});

describe('MonthlyAssignmentPlanner table', () => {
	it('flags a person assigned on a day they are unavailable and replaces them from the Conflicts panel', async () => {
		const { onSetAssignment } = renderPlanner({
			assignments: [duty('2026-10-21', 'type-sd', 'p-okafor')],
			availabilityEntries: [
				{
					id: 'leave-1',
					personnelId: 'p-okafor',
					statusTypeId: 'leave',
					startDate: '2026-10-20',
					endDate: '2026-10-23'
				}
			]
		});

		expect(
			screen.getByRole('button', { name: /Staff Duty, Wed 21 Oct: SGT Okafor, Ife, unavailable: Leave 20–23 Oct/ })
		).toBeTruthy();
		const panel = screen.getByRole('region', { name: 'Conflicts' });

		await fireEvent.click(within(panel).getByRole('button', { name: 'Find replacement for Staff Duty, Wed 21 Oct' }));
		await fireEvent.click(await screen.findByRole('option', { name: /Kim, Jae-won/ }));

		await waitFor(() => expect(onSetAssignment).toHaveBeenCalledWith('2026-10-21', 'type-sd', 'p-kim'));
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Staff Duty, Wed 21 Oct: / }));
	});

	it('clears a single slot from its picker, and offers no clear for an open slot', async () => {
		const { onSetAssignment } = renderPlanner({ assignments: [duty('2026-10-06', 'type-sd', 'p-kim')] });

		await fireEvent.click(screen.getByRole('button', { name: 'Assign Staff Duty, Mon 5 Oct' }));
		await screen.findByRole('dialog', { name: 'Staff Duty, Mon 5 Oct' });
		expect(screen.queryByRole('button', { name: 'Clear assignment' })).toBeNull();
		await fireEvent.keyDown(screen.getByRole('combobox', { name: 'Find person' }), { key: 'Escape' });
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

		await fireEvent.click(screen.getByRole('button', { name: /Staff Duty, Tue 6 Oct: SGT Kim/ }));
		await fireEvent.click(await screen.findByRole('button', { name: 'Clear assignment' }));

		await waitFor(() => expect(onSetAssignment).toHaveBeenCalledWith('2026-10-06', 'type-sd', ''));
	});
});

describe('MonthlyAssignmentPlanner roster counts', () => {
	const entry = (personId: string, count: number, effect: RosterEntry['effect'] = null): RosterEntry => ({
		personId,
		count,
		effect
	});

	function staffDutyRoster(overrides: Partial<RosterView> = {}): RosterView {
		const standing = [entry('p-okafor', 12, { code: 'A', reason: 'Leave' }), entry('p-kim', 9), entry('p-moss', 0)];
		return {
			typeId: 'type-sd',
			current: [{ track: 'all', entries: standing }],
			todayAssignee: 'p-moss',
			excused: ['p-hale'],
			covered: new Set(['2026-10-20']),
			conflicts: [],
			swaps: [],
			...overrides
		};
	}

	const moss = person('p-moss', 'SPC', 'Moss', 'Ray');

	const detailDay: RosterDayRead = {
		status: 'ready',
		day: {
			track: 'all',
			standing: [
				{ personId: 'p-okafor', count: 12, effect: { code: 'A', reason: 'Leave' } },
				{ personId: 'p-kim', count: 9, effect: null },
				{ personId: 'p-moss', count: 0, effect: null }
			]
		}
	};

	it('shows no counts, no DA 6 link and keeps Quick fill when the operator cannot see the whole Organization', async () => {
		renderPlanner();

		expect(screen.queryByRole('region', { name: 'Roster · count today' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Fill Staff Duty from roster' })).toBeNull();
		const menu = await openColumnMenu();
		expect(screen.queryByRole('button', { name: 'One person instead' })).toBeNull();
		expect(within(menu).queryByRole('link', { name: 'Open the DA 6' })).toBeNull();
	});

	describe('conflicts against a roster view', () => {
		const savedLeave: AvailabilityEntry = {
			id: 'leave-1',
			personnelId: 'p-okafor',
			statusTypeId: 'leave',
			startDate: '2026-10-20',
			endDate: '2026-10-23'
		};
		const okaforOn21 = /Staff Duty, Wed 21 Oct: SGT Okafor, Ife, unavailable: Leave 20–23 Oct/;
		const coveringView = new Map([['type-sd', staffDutyRoster({ covered: new Set(['2026-10-21']) })]]);

		it('flags a Leave saved after a roster refresh failed instead of trusting the stale view', () => {
			renderPlanner({
				assignments: [duty('2026-10-21', 'type-sd', 'p-okafor')],
				availabilityEntries: [savedLeave],
				rosters: { views: coveringView, stale: true }
			});

			expect(screen.getByRole('button', { name: okaforOn21 })).toBeTruthy();
			expect(within(screen.getByRole('region', { name: 'Conflicts' })).getByText(/SGT Okafor, Ife/)).toBeTruthy();
		});
	});

	it('reaches anyone not excused by name search only, tagged Count unavailable, when the roster day failed', async () => {
		const retryDay = vi.fn();
		const onSetAssignment = vi.fn(async () => true);
		renderPlanner({
			personnel: [kim, okafor, hale, moss],
			onSetAssignment,
			rosters: { views: new Map([['type-sd', staffDutyRoster()]]), day: () => ({ status: 'error' }), retryDay }
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Assign Staff Duty, Tue 20 Oct' }));
		const dialog = await screen.findByRole('dialog', { name: 'Staff Duty, Tue 20 Oct' });

		expect(within(dialog).getByRole('alert').textContent).toContain('Roster counts could not be loaded.');
		expect(within(dialog).queryAllByRole('option')).toEqual([]);
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Retry' }));
		expect(retryDay).toHaveBeenCalledWith('type-sd', '2026-10-20');

		await fireEvent.input(screen.getByRole('combobox', { name: 'Find person' }), { target: { value: 'moss' } });
		const found = await screen.findByRole('option', { name: /Moss, Ray/ });
		expect(found.getAttribute('aria-label')).toBe('SPC Moss, Ray, count unavailable');
		await fireEvent.input(screen.getByRole('combobox', { name: 'Find person' }), { target: { value: 'hale' } });
		expect(screen.queryByRole('option', { name: /Hale, Corey/ })).toBeNull();
		await fireEvent.input(screen.getByRole('combobox', { name: 'Find person' }), { target: { value: 'moss' } });
		await fireEvent.click(await screen.findByRole('option', { name: /Moss, Ray/ }));
		expect(onSetAssignment).toHaveBeenCalledWith('2026-10-20', 'type-sd', 'p-moss');
	});

	it('previews Fill from roster for the open days from tomorrow, writes the previewed picks and closes once they land', async () => {
		vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 9, 16) });
		const preview = vi.fn(
			async (): Promise<RosterFillPreview> => ({
				picks: [
					{ date: '2026-10-17', personId: 'p-kim', count: 13, passedOver: [], returningFrom: 'TDY' },
					{
						date: '2026-10-18',
						personId: 'p-moss',
						count: 12,
						passedOver: [{ personId: 'p-okafor', count: 12, code: 'A', reason: 'Leave' }],
						returningFrom: null
					}
				],
				unfilled: []
			})
		);
		const manual = duty('2026-10-19', 'type-sd', 'p-kim');
		const fill = vi.fn(async (typeId: string, _from: string, _through: string, picks: RosterFillPick[]) => {
			await planner.rerender({
				assignments: [manual, ...picks.map((pick) => duty(pick.date, typeId, pick.personId))]
			});
			return 'saved' as const;
		});
		const planner = renderPlanner({
			personnel: [kim, okafor, hale, moss],
			assignments: [manual],
			rosters: { views: new Map([['type-sd', staffDutyRoster()]]), preview, fill }
		});

		await fireEvent.click(screen.getByRole('button', { name: 'Fill Staff Duty from roster' }));
		const dialog = await screen.findByRole('dialog', { name: 'Fill from roster, Staff Duty' });

		expect(preview).toHaveBeenCalledWith('type-sd', '2026-10-17', '2026-10-31');
		expect(within(dialog).getByText(/^14 open days\./)).toBeTruthy();
		const picks = await within(dialog).findByRole('list', { name: 'Roster picks' });
		expect(
			within(picks)
				.getAllByRole('listitem')
				.map((row) => row.textContent!.replace(/\s+/g, ' ').trim())
		).toEqual([
			'17 Sat SGT Kim back from TDY 13',
			'18 Sun SPC Moss 12 Skipped SGT Okafor (12). On Leave, count holds.'
		]);

		await fireEvent.click(within(dialog).getByRole('button', { name: 'Fill 2 days' }));

		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		const [previewed] = await Promise.all(preview.mock.results.map((result) => result.value));
		expect(fill).toHaveBeenCalledWith('type-sd', '2026-10-17', '2026-10-31', previewed.picks);
		expect(preview).toHaveBeenCalledTimes(1);
	});

	it("locks every assignment action and offers Retry while the month's re-read after a refused write has failed", async () => {
		const onRetry = vi.fn();
		renderPlanner({
			assignments: [duty('2026-10-20', 'type-sd', 'p-okafor')],
			personnel: [kim, okafor, hale, moss],
			rosters: {
				views: new Map([
					[
						'type-sd',
						staffDutyRoster({
							conflicts: [{ date: '2026-10-20', personId: 'p-okafor', code: 'A', reason: 'Leave' }]
						})
					]
				])
			},
			staleAssignments: { retrying: false, onRetry }
		});

		const alert = screen.getByRole('alert');
		expect(alert.textContent).toContain('could not be read again');
		expect((screen.getByRole('button', { name: 'Assign Staff Duty, Wed 21 Oct' }) as HTMLButtonElement).disabled).toBe(
			true
		);
		expect((screen.getByRole('button', { name: 'Staff Duty column actions' }) as HTMLButtonElement).disabled).toBe(
			true
		);
		expect(
			(
				within(screen.getByRole('region', { name: 'Conflicts' })).getByRole('button', {
					name: 'Find replacement for Staff Duty, Tue 20 Oct'
				}) as HTMLButtonElement
			).disabled
		).toBe(true);

		await fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
		expect(onRetry).toHaveBeenCalledTimes(1);
	});

	describe('Find replacement', () => {
		const okaforOnLeave: DailyAssignment[] = [duty('2026-10-20', 'type-sd', 'p-okafor')];
		const leaveConflict = staffDutyRoster({
			conflicts: [{ date: '2026-10-20', personId: 'p-okafor', code: 'A', reason: 'Leave' }]
		});

		function plan(selected: string, overrides: Partial<RosterReplacement> = {}): RosterReplacement {
			return {
				date: '2026-10-20',
				replacing: { personId: 'p-okafor', count: 12, effect: { code: 'A', reason: 'Leave' } },
				nextUp: 'p-kim',
				candidates: [
					{ personId: 'p-kim', count: 9, adjacent: [{ name: 'CQ', day: 'after' }] },
					{ personId: 'p-moss', count: 0, adjacent: [] }
				],
				cantPull: [{ personId: 'p-okafor', count: 12, code: 'A', reason: 'Leave' }],
				selected,
				repicks: selected === 'p-kim' ? [{ date: '2026-10-23', was: 'p-kim', personId: 'p-moss' }] : [],
				unfilled: [],
				...overrides
			};
		}

		async function openReplacement() {
			const panel = screen.getByRole('region', { name: 'Conflicts' });
			await fireEvent.click(within(panel).getByRole('button', { name: 'Find replacement for Staff Duty, Tue 20 Oct' }));
			return screen.findByRole('dialog', { name: 'Replace SGT Okafor, Staff Duty, Tue 20 Oct' });
		}

		it("preselects the rule's pick, previews the re-picks for another choice and assigns it with them", async () => {
			const replacement = vi.fn(async (_typeId: string, _date: string, assigneeId?: string) =>
				plan(assigneeId ?? 'p-kim')
			);
			const { promise, resolve } = Promise.withResolvers<'saved'>();
			const replace = vi.fn(() => promise);
			renderPlanner({
				assignments: okaforOnLeave,
				personnel: [kim, okafor, hale, moss],
				rosters: { views: new Map([['type-sd', leaveConflict]]), replacement, replace }
			});

			const dialog = await openReplacement();
			const next = await within(dialog).findByRole('radio', { name: 'SGT Kim, count 9, next up, CQ the next day' });
			expect(next.getAttribute('aria-checked')).toBe('true');
			await waitFor(() => expect(document.activeElement).toBe(next));
			expect(within(dialog).getByText('SGT Okafor · Leave, holds at 12')).toBeTruthy();
			expect(
				within(within(dialog).getByRole('list', { name: 'Re-picked days' }).firstElementChild as HTMLElement).getByText(
					'SPC Moss'
				)
			).toBeTruthy();
			expect(replacement).toHaveBeenCalledWith('type-sd', '2026-10-20', undefined);

			await fireEvent.click(within(dialog).getByRole('radio', { name: 'SPC Moss, count 0' }));
			await waitFor(() => expect(replacement).toHaveBeenLastCalledWith('type-sd', '2026-10-20', 'p-moss'));
			await waitFor(() => expect(within(dialog).queryByRole('list', { name: 'Re-picked days' })).toBeNull());
			await fireEvent.click(within(dialog).getByRole('button', { name: 'Assign Moss' }));

			expect(replace).toHaveBeenCalledWith('type-sd', plan('p-moss'));
			expect(screen.getByRole('dialog')).toBe(dialog);
			resolve('saved');
			await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
			expect(document.activeElement).toBe(
				screen.getByRole('button', { name: 'Find replacement for Staff Duty, Tue 20 Oct' })
			);
		});

		it('shows a failed preview with a retry, blocks a replacement that leaves a day unfilled, and hands off to the duty picker', async () => {
			const replacement = vi
				.fn<() => Promise<RosterReplacement>>()
				.mockRejectedValueOnce(new Error('Server unavailable'))
				.mockResolvedValue(plan('p-kim', { repicks: [], unfilled: ['2026-10-23'] }));
			renderPlanner({
				assignments: okaforOnLeave,
				personnel: [kim, okafor, hale, moss],
				rosters: { views: new Map([['type-sd', leaveConflict]]), replacement }
			});

			const dialog = await openReplacement();
			expect(await within(dialog).findByText('Server unavailable')).toBeTruthy();
			await fireEvent.click(within(dialog).getByRole('button', { name: 'Retry preview' }));

			expect(await within(dialog).findByText(/Nobody on the roster can take 23 Oct/)).toBeTruthy();
			expect((within(dialog).getByRole('button', { name: 'Assign Kim' }) as HTMLButtonElement).disabled).toBe(true);

			await fireEvent.click(within(dialog).getByRole('button', { name: 'Someone else' }));
			expect(await screen.findByRole('dialog', { name: 'Staff Duty, Tue 20 Oct' })).toBeTruthy();
			expect(screen.queryByRole('dialog', { name: /^Replace/ })).toBeNull();
		});

		it('returns a Someone else pick off the roster to the replacement, previews its re-picks and assigns them together', async () => {
			const replacement = vi.fn(async (_typeId: string, _date: string, assigneeId?: string) =>
				assigneeId === 'p-reed'
					? plan('p-reed', { repicks: [{ date: '2026-10-23', was: 'p-moss', personId: 'p-kim' }] })
					: plan('p-kim')
			);
			const replace = vi.fn(async () => 'saved' as const);
			const { onSetAssignment } = renderPlanner({
				assignments: okaforOnLeave,
				personnel: [kim, okafor, hale, moss, reed],
				rosters: { views: new Map([['type-sd', leaveConflict]]), replacement, replace, day: () => detailDay }
			});

			const dialog = await openReplacement();
			await within(dialog).findByRole('button', { name: 'Assign Kim' });
			const someoneElse = within(dialog).getByRole('button', { name: 'Someone else' });
			expect(document.getElementById(someoneElse.getAttribute('aria-describedby')!)?.textContent).toMatch(
				/re-picks the later roster days too/
			);
			await fireEvent.click(someoneElse);
			const picker = await screen.findByRole('dialog', { name: 'Staff Duty, Tue 20 Oct' });
			expect(document.getElementById(picker.getAttribute('aria-describedby')!)?.textContent).toMatch(
				/re-picks the later roster days too/
			);
			expect(within(picker).queryByRole('option', { name: /Okafor/ })).toBeNull();
			expect(within(picker).queryByRole('button', { name: 'Clear assignment' })).toBeNull();
			await fireEvent.input(within(picker).getByRole('combobox', { name: 'Find person' }), {
				target: { value: 'reed' }
			});
			await fireEvent.click(await within(picker).findByRole('option', { name: 'PV2 Reed, Sam, not on this roster' }));

			const back = await screen.findByRole('dialog', { name: 'Replace SGT Okafor, Staff Duty, Tue 20 Oct' });
			const picked = await within(back).findByRole('radio', { name: 'PV2 Reed, Not on this roster' });
			expect(picked.getAttribute('aria-checked')).toBe('true');
			expect(replacement).toHaveBeenLastCalledWith('type-sd', '2026-10-20', 'p-reed');
			const repicked = await within(back).findByRole('list', { name: 'Re-picked days' });
			expect(repicked.textContent!.replace(/\s+/g, ' ').trim()).toBe('23 Fri SPC Moss SGT Kim');
			await fireEvent.click(within(back).getByRole('button', { name: 'Assign Reed' }));

			expect(replace).toHaveBeenCalledWith(
				'type-sd',
				plan('p-reed', { repicks: [{ date: '2026-10-23', was: 'p-moss', personId: 'p-kim' }] })
			);
			expect(onSetAssignment).not.toHaveBeenCalled();
			await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		});
	});
});

describe('MonthlyAssignmentPlanner duty swaps', () => {
	const planned = [duty('2026-10-20', 'type-sd', 'p-kim'), duty('2026-10-27', 'type-sd', 'p-okafor')];
	const swapped = {
		id: 'swap-1',
		days: [
			{ date: '2026-10-20', heldBy: 'p-okafor' },
			{ date: '2026-10-27', heldBy: 'p-kim' }
		]
	} as const;

	function rosterView(overrides: Partial<RosterView> = {}): RosterView {
		return {
			typeId: 'type-sd',
			current: null,
			todayAssignee: null,
			excused: [],
			covered: new Set(['2026-10-20', '2026-10-27']),
			conflicts: [],
			swaps: [],
			...overrides
		};
	}

	const options = (warnings: RosterSwapOptions['days'][number]['warnings'] = []): RosterSwapOptions => ({
		date: '2026-10-20',
		personId: 'p-kim',
		days: [{ date: '2026-10-27', personId: 'p-okafor', warnings }]
	});

	function renderSwaps(
		rosters: NonNullable<Parameters<typeof renderPlanner>[0]>['rosters'],
		assignments: DailyAssignment[] = planned
	) {
		vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 9, 16) });
		return renderPlanner({ assignments, personnel: [kim, okafor, hale], rosters });
	}

	async function openPicker(name: string) {
		await fireEvent.click(screen.getByRole('button', { name: new RegExp(`^Staff Duty, ${name}:`) }));
		return screen.findByRole('dialog', { name: `Staff Duty, ${name}` });
	}

	async function openSwap() {
		const picker = await openPicker('Tue 20 Oct');
		await fireEvent.click(within(picker).getByRole('button', { name: 'Swap with…' }));
		return screen.findByRole('dialog', { name: 'Swap Staff Duty, Tue 20 Oct' });
	}

	it('holds a skeleton where the days will appear, then previews both days with their warnings and posts the swap', async () => {
		const read = Promise.withResolvers<RosterSwapOptions>();
		const swapOptions = vi.fn(() => read.promise);
		const swap = vi.fn(async (): Promise<RosterSwapOutcome> => ({ status: 'saved' }));
		renderSwaps({ views: new Map([['type-sd', rosterView()]]), swapOptions, swap });

		const dialog = await openSwap();
		expect(within(dialog).getByRole('status', { name: 'Loading days to swap with' })).toBeTruthy();
		expect((within(dialog).getByRole('button', { name: 'Swap days' }) as HTMLButtonElement).disabled).toBe(true);
		expect(swapOptions).toHaveBeenCalledWith('type-sd', '2026-10-20');

		read.resolve(options([{ personId: 'p-okafor', date: '2026-10-20', code: 'A', reason: 'Leave' }]));
		const choice = await within(dialog).findByRole('radio', { name: /^Tue 27 Oct, SGT Okafor/ });
		expect(within(dialog).queryByRole('status', { name: 'Loading days to swap with' })).toBeNull();
		await fireEvent.click(choice);

		const after = within(dialog).getByRole('list', { name: 'Swapped days' });
		expect(
			within(after)
				.getAllByRole('listitem')
				.map((row) => row.textContent!.replace(/\s+/g, ' ').trim())
		).toEqual(['Tue 20 Oct SGT Kim SGT Okafor', 'Tue 27 Oct SGT Okafor SGT Kim']);
		expect(within(dialog).getAllByText(/Okafor · Leave \(A\) on Tue 20 Oct/).length).toBeGreaterThan(0);
		expect(swap).not.toHaveBeenCalled();

		await fireEvent.click(within(dialog).getByRole('button', { name: 'Swap days' }));
		expect(swap).toHaveBeenCalledWith('type-sd', [
			{ date: '2026-10-20', was: 'p-kim' },
			{ date: '2026-10-27', was: 'p-okafor' }
		]);
		await waitFor(() => expect(screen.queryByRole('dialog', { name: /^Swap Staff Duty/ })).toBeNull());
	});

	it('reloads the days and stays open when the roster changed, and shows the server reason for any other refusal', async () => {
		const swapOptions = vi.fn(async () => options());
		const swap = vi
			.fn<() => Promise<RosterSwapOutcome>>()
			.mockResolvedValueOnce({ status: 'changed' })
			.mockResolvedValueOnce({ status: 'refused', message: 'Swap only today or later days.' });
		renderSwaps({ views: new Map([['type-sd', rosterView()]]), swapOptions, swap });

		const dialog = await openSwap();
		await fireEvent.click(await within(dialog).findByRole('radio', { name: /^Tue 27 Oct/ }));
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Swap days' }));

		await waitFor(() => expect(swapOptions).toHaveBeenCalledTimes(2));
		expect(
			(await within(dialog).findAllByRole('alert')).some((alert) => /roster changed/.test(alert.textContent!))
		).toBe(true);
		expect(screen.getByRole('dialog', { name: 'Swap Staff Duty, Tue 20 Oct' })).toBe(dialog);

		await fireEvent.click(await within(dialog).findByRole('radio', { name: /^Tue 27 Oct/ }));
		await fireEvent.click(within(dialog).getByRole('button', { name: 'Swap days' }));
		expect(await within(dialog).findByText('Swap only today or later days.')).toBeTruthy();
		expect(screen.getByRole('dialog', { name: 'Swap Staff Duty, Tue 20 Oct' })).toBe(dialog);
	});

	it('offers no swap to an operator without roster counts, or on a day that has passed', async () => {
		renderPlanner({ assignments: planned, personnel: [kim, okafor, hale] });
		const picker = await openPicker('Tue 20 Oct');
		expect(within(picker).queryByRole('button', { name: 'Swap with…' })).toBeNull();
		cleanup();

		vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 9, 21) });
		renderPlanner({
			assignments: planned,
			personnel: [kim, okafor, hale],
			rosters: { views: new Map([['type-sd', rosterView()]]) }
		});
		const past = await openPicker('Tue 20 Oct');
		expect(within(past).queryByRole('button', { name: 'Swap with…' })).toBeNull();
	});

	it('marks a swapped day with who held it, names the swap in its picker, and undoes it while both days are ahead', async () => {
		const undoSwap = vi.fn(async () => true);
		renderSwaps({ views: new Map([['type-sd', rosterView({ swaps: [swapped] })]]), undoSwap });

		expect(
			screen.getByRole('button', { name: /^Staff Duty, Tue 20 Oct:.*swapped with 27 Oct, held by SGT Okafor/ })
		).toBeTruthy();
		const picker = await openPicker('Tue 20 Oct');
		expect(within(picker).queryByRole('button', { name: 'Swap with…' })).toBeNull();
		expect(document.getElementById('duty-picker-swapped')!.textContent!.replace(/\s+/g, ' ')).toMatch(
			/27 Oct.*Okafor held this day.*Kim stands it.*Saving another person or clearing this day ends the swap/
		);

		await fireEvent.click(within(picker).getByRole('button', { name: 'Undo swap' }));
		expect(undoSwap).toHaveBeenCalledWith('swap-1');
		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
	});
});

describe('MonthlyAssignmentPlanner Copy', () => {
	const leaveOn2nd: AvailabilityEntry = {
		id: 'leave-okafor',
		personnelId: 'p-okafor',
		statusTypeId: 'leave',
		startDate: '2026-10-02',
		endDate: '2026-10-02'
	};
	const lastWeek = [
		duty('2026-09-24', 'type-sd', 'p-kim'),
		duty('2026-09-25', 'type-sd', 'p-okafor'),
		duty('2026-09-26', 'type-sd', 'p-reed'),
		duty('2026-09-27', 'type-sd', 'p-kim')
	];

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	async function openCopy(
		entry: 'Previous week…' | 'Previous month…',
		props: Parameters<typeof renderPlanner>[0] = {}
	) {
		const { layOut } = stubToolbarWidths();
		const planner = renderPlanner({ personnel: [kim, okafor, hale, reed], ...props });
		await layOut(4000);
		const copy = within(screen.getByRole('toolbar', { name: 'Planner actions' })).getByRole('button', { name: 'Copy' });
		copy.focus();
		await fireEvent.keyDown(copy, { key: 'Enter' });
		await fireEvent.click(await screen.findByRole('menuitem', { name: entry }));
		return { ...planner, dialog: await screen.findByRole('dialog') };
	}

	it('previews the empty slots a week fills, the filled ones it leaves alone and each skip, then saves exactly the fills', async () => {
		const toast = vi.spyOn(toastStore, 'success').mockImplementation(() => 'toast-id');
		const { onSetAssignmentBatch, dialog } = await openCopy('Previous week…', {
			assignments: [...lastWeek, duty('2026-10-03', 'type-sd', 'p-hale')],
			availabilityEntries: [leaveOn2nd]
		});

		expect(within(dialog).getByRole('combobox', { name: 'Week to fill' })).toHaveProperty('value', '2026-09-28');
		const skips = within(dialog).getByRole('list');
		expect(skips.textContent).toContain('Okafor');
		expect(skips.textContent).toContain('Leave 2 Oct');

		await fireEvent.click(within(dialog).getByRole('button', { name: 'Copy 2 slots' }));

		await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		expect(onSetAssignmentBatch).toHaveBeenCalledExactlyOnceWith([
			{ date: '2026-10-01', assignmentTypeId: 'type-sd', assigneeId: 'p-kim' },
			{ date: '2026-10-04', assignmentTypeId: 'type-sd', assigneeId: 'p-kim' }
		]);
		expect(toast).toHaveBeenCalledTimes(1);
	});

	it('copies the previous month by day number and cannot save when nothing is left to copy', async () => {
		const { onSetAssignmentBatch, dialog } = await openCopy('Previous month…', {
			assignments: [duty('2026-09-15', 'type-sd', 'p-kim'), duty('2026-09-30', 'type-sd', 'p-reed')]
		});

		await fireEvent.click(within(dialog).getByRole('button', { name: 'Copy 2 slots' }));
		await waitFor(() => expect(onSetAssignmentBatch).toHaveBeenCalledTimes(1));
		expect(onSetAssignmentBatch.mock.calls[0][0]).toEqual([
			{ date: '2026-10-15', assignmentTypeId: 'type-sd', assigneeId: 'p-kim' },
			{ date: '2026-10-30', assignmentTypeId: 'type-sd', assigneeId: 'p-reed' }
		]);
		cleanup();

		const empty = await openCopy('Previous month…');
		expect(within(empty.dialog).getByRole('button', { name: 'Copy 0 slots' })).toHaveProperty('disabled', true);
	});
});
