// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { personnelStore } from '$features/personnel/stores/personnel.svelte';
import { groupCatalogSnapshots, groupsStore, pinnedGroupsSnapshots, pinnedGroupsStore } from '$features/personnel';
import { buildGroupTree, soleLeafGroup } from '../groupTree';
import { SvelteSet } from 'svelte/reactivity';
import type { Personnel } from '../personnel.types';
import type { PersonnelPageContext } from '$features/personnel/contexts/PersonnelPageContext.svelte';
import type { UpcomingLossRecord } from '$features/personnel/contracts';
import type { ClientAffordance } from '$lib/access/clientAccess';
import { endOrganizationLifetime } from '$lib/stores/core';

const {
	gotoMock,
	shallowGotoMock,
	beforeNavigateMock,
	invalidateMock,
	toastSuccessMock,
	toastInfoMock,
	toastErrorMock,
	toastWarningMock,
	downloadRosterExportMock
} = vi.hoisted(() => ({
	gotoMock: vi.fn(),
	shallowGotoMock: vi.fn(),
	beforeNavigateMock: vi.fn(),
	invalidateMock: vi.fn(),
	toastSuccessMock: vi.fn(),
	toastInfoMock: vi.fn(),
	toastErrorMock: vi.fn(),
	toastWarningMock: vi.fn(),
	downloadRosterExportMock: vi.fn()
}));

vi.mock('$lib/utils/browserStorage', () => ({ getBrowserLocalStorage: () => globalThis.localStorage }));
vi.mock('$app/navigation', () => ({
	goto: (...args: [string, { shallow?: boolean }?]) =>
		args[1]?.shallow ? shallowGotoMock(...args) : gotoMock(...args),
	beforeNavigate: beforeNavigateMock,
	invalidate: invalidateMock
}));

const pageMock = $state<{ url: URL; shallow: { url: URL } | null }>({
	url: new URL('http://localhost/org/org-1/personnel'),
	shallow: null
});

vi.mock('$app/state', () => ({
	page: {
		get url() {
			return pageMock.url;
		},
		get shallow() {
			return pageMock.shallow;
		},
		state: {}
	}
}));

vi.mock('../rosterExport', async (importOriginal) => ({
	...(await importOriginal<typeof import('../rosterExport')>()),
	downloadRosterExport: downloadRosterExportMock
}));

vi.mock('svelte-sonner', () => ({
	toast: {
		success: toastSuccessMock,
		info: toastInfoMock,
		error: toastErrorMock,
		warning: toastWarningMock,
		dismiss: vi.fn()
	}
}));

import PersonnelPageView from './PersonnelPageView.svelte';
import { RosterSignals } from '../rosterSignals.svelte';
import { RosterPeek } from '../rosterPeek.svelte';
import type { RosterPeekRead, RosterPeekSection } from '../rosterPeek';

const personnel: Personnel[] = [
	{
		id: 'person-1',
		rank: 'SGT',
		lastName: 'Smith',
		firstName: 'Jane',
		mos: '68W',
		clinicRole: 'Medic',
		groupId: 'group-1',
		groupName: 'Alpha',
		archivedAt: null,
		ets: null,
		deros: null,
		slug: 'smith-jane'
	}
];

async function confirmArchiveDialog(): Promise<void> {
	const dialog = await screen.findByRole('alertdialog');
	await fireEvent.click(within(dialog).getByRole('button', { name: 'Archive' }));
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (error: Error) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

function archiveCtx(orgId = 'org-1'): PersonnelPageContext {
	return makeCtx({
		orgId,
		canArchivePersonnelRecord: () => true,
		personnelArchiveAffordance: () => allowedAffordance()
	});
}

function batchResponse(result: unknown) {
	return { ok: true, json: async () => result };
}

function submittedIds(fetchMock: ReturnType<typeof vi.fn>): string[][] {
	return fetchMock.mock.calls.map((call) => JSON.parse(String(call[1].body)).ids);
}

async function selectBulkPersonnel(labels: string[]) {
	for (const name of labels) await fireEvent.click(screen.getByRole('checkbox', { name }));
}

const bulkBar = () => within(screen.getByRole('toolbar', { name: 'Selected people' }));
const archiveButton = () => bulkBar().getByRole('button', { name: 'Archive…' });

async function submitBulkSelection() {
	await fireEvent.click(archiveButton());
	await confirmArchiveDialog();
}

function bulkCtx(overrides: Partial<PersonnelPageContext> = {}): PersonnelPageContext {
	return makeCtx(
		{
			canManagePersonnelRecord: () => true,
			canExportPersonnelRecord: () => true,
			canArchivePersonnelRecord: () => true,
			canManagePersonnelInGroup: () => true,
			personnelRecordAffordance: () => allowedAffordance(),
			personnelArchiveAffordance: () => allowedAffordance()
		},
		overrides
	);
}

function makePerson(index: number): Personnel {
	return {
		id: `person-${index}`,
		rank: 'SGT',
		lastName: `Soldier${String(index).padStart(3, '0')}`,
		firstName: 'Test',
		mos: '68W',
		clinicRole: 'Medic',
		groupId: 'group-1',
		groupName: 'Alpha',
		archivedAt: null,
		ets: null,
		deros: null,
		slug: `soldier-${index}`
	};
}

function makeCtx(...overrides: Partial<PersonnelPageContext>[]): PersonnelPageContext {
	const filterPersonnel = (items: Personnel[], query: string): Personnel[] => {
		const normalized = query.trim().toLowerCase();
		if (!normalized) return items;
		return items.filter((person) =>
			[
				person.rank,
				person.firstName,
				person.lastName,
				`${person.firstName} ${person.lastName}`,
				`${person.lastName}, ${person.firstName}`,
				person.mos,
				person.clinicRole,
				person.groupName
			].some((value) => value?.toLowerCase().includes(normalized))
		);
	};
	const activePersonnel = () => personnelStore.items.filter((person) => !person.archivedAt);
	let viewMode = $state<'alphabetical' | 'by-group'>('alphabetical');
	let searchQuery = $state('');

	const signals = new RosterSignals({ readPeople: vi.fn(), browserDay: () => '2026-10-23' });
	const ctx = {
		data: { orgId: 'org-1', asOf: '2026-10-06' },
		orgId: 'org-1',
		orgName: 'C Co',
		orgUrlSegment: 'org-1',
		signals,
		peek: new RosterPeek('org-1', { readSection: () => new Promise<never>(() => {}) }),
		lossesEnabled: true,
		expectedChipCount: 4,
		canViewAvailability: false,
		signalRow: (person: Personnel) => signals.row(person.id),
		summarizeSignals: (people: Personnel[]) =>
			signals.summarize(
				people.map((person) => person.id),
				new Map(),
				true
			),
		canAddPersonnel: false,
		canImportPersonnel: false,
		canManageGroups: false,
		canViewRoster: true,
		canManagePersonnelRecord: () => false,
		canReadPersonnelDetails: false,
		canOpenPersonnelDetail: () => false,
		canArchivePersonnelRecord: () => false,
		canExportPersonnelRecord: () => false,
		canManagePersonnelInGroup: () => false,
		groupOrder: [
			{ id: 'group-1', name: 'Alpha', sortOrder: 0, parentId: null, depth: 1 as const },
			{ id: 'group-2', name: 'Bravo', sortOrder: 1, parentId: null, depth: 1 as const }
		],
		canPinGroups: true,
		personnelRecordAffordance: () => deniedAffordance(),
		personnelArchiveAffordance: () => deniedAffordance(),
		get viewMode() {
			return viewMode;
		},
		set viewMode(value: 'alphabetical' | 'by-group') {
			viewMode = value;
		},
		get searchQuery() {
			return searchQuery;
		},
		set searchQuery(value: string) {
			searchQuery = value;
		},
		totalPersonnel: personnelStore.items.length,
		get allActivePersonnel() {
			return activePersonnel();
		},
		get alphabeticalPersonnel() {
			return filterPersonnel(activePersonnel(), ctx.searchQuery);
		},
		get filteredPersonnel() {
			return filterPersonnel(activePersonnel(), ctx.searchQuery);
		},
		getPersonnelById: (id: string) => personnelStore.getById(id),
		upcomingLossMap: new Map<string, UpcomingLossRecord>(),
		handleAdd: vi.fn(),
		openGroupEditor: vi.fn(),
		collapsedGroups: new SvelteSet<string>(),
		toggleGroup(key: string): void {
			if (!ctx.collapsedGroups.delete(key)) ctx.collapsedGroups.add(key);
		},
		get groupTree() {
			return buildGroupTree(groupsStore.orgId === ctx.orgId ? groupsStore.items : [], {
				pinnedIds: ctx.canPinGroups ? pinnedGroupsStore.list : []
			});
		},
		get soleLeafGroup() {
			return soleLeafGroup(ctx.groupTree, ctx.canPinGroups);
		}
	};

	for (const override of overrides) {
		Object.defineProperties(ctx, Object.getOwnPropertyDescriptors(override));
	}
	return ctx as unknown as PersonnelPageContext;
}

function allowedAffordance(overrides: Partial<ClientAffordance> = {}): ClientAffordance {
	return {
		allowed: true,
		visible: true,
		disabled: false,
		reason: 'allowed:capability',
		explanation: '',
		decision: {} as never,
		...overrides
	};
}

function deniedAffordance(overrides: Partial<ClientAffordance> = {}): ClientAffordance {
	return {
		allowed: false,
		visible: false,
		disabled: false,
		reason: 'denied:missing-capability',
		explanation: '',
		decision: {} as never,
		...overrides
	};
}

describe('PersonnelPageView', () => {
	beforeEach(() => {
		personnelStore.load(personnel, 'org-1');
		pinnedGroupsSnapshots.load([], 'org-1');
		vi.stubGlobal('fetch', vi.fn());
		gotoMock.mockReset();
		beforeNavigateMock.mockReset();
		invalidateMock.mockReset();
		pageMock.url = new URL('http://localhost/org/org-1/personnel');
		pageMock.shallow = null;
		shallowGotoMock.mockReset();
		shallowGotoMock.mockImplementation((href: string) => {
			pageMock.shallow = { url: new URL(href, pageMock.url) };
		});
		toastSuccessMock.mockReset();
		toastInfoMock.mockReset();
		toastErrorMock.mockReset();
		toastWarningMock.mockReset();
		downloadRosterExportMock.mockReset();
	});

	afterEach(() => {
		cleanup();
		personnelStore.load([], 'org-test-reset');
		pinnedGroupsSnapshots.load([], 'org-test-reset');
		groupCatalogSnapshots.load([], 'org-test-reset');
		vi.unstubAllGlobals();
	});

	it('lets a viewer who may only archive select People and offers them Archive alone', async () => {
		render(PersonnelPageView, { props: { ctx: archiveCtx() } });

		const toolbar = screen.getByRole('toolbar', { name: 'Personnel controls' });
		expect(within(toolbar).queryByRole('link', { name: 'Import' })).toBeNull();
		expect(within(toolbar).queryByRole('button', { name: 'Add Person' })).toBeNull();
		await selectBulkPersonnel(['Select SGT Smith, Jane']);

		expect(
			bulkBar()
				.getAllByRole('button')
				.map((button) => button.getAttribute('title'))
		).toEqual(['Archive…', 'Clear selection (Esc)']);
	});

	function openableCtx(overrides: Partial<PersonnelPageContext> = {}): PersonnelPageContext {
		return makeCtx(
			{
				canManagePersonnelRecord: (person: Personnel) => person.id === 'person-1',
				canReadPersonnelDetails: true,
				canOpenPersonnelDetail: () => true,
				personnelRecordAffordance: () => allowedAffordance()
			},
			overrides
		);
	}

	describe('a second Note while a composer holds typed text', () => {
		async function typeInSmithComposer() {
			personnelStore.load([personnel[0], { ...makePerson(2), lastName: 'Young', slug: 'young-test' }], 'org-1');
			const ctx = openableCtx({ canManagePersonnelRecord: () => true });
			render(PersonnelPageView, { props: { ctx } });
			await fireEvent.click(screen.getAllByRole('button', { name: 'Note for SGT Smith, Jane' })[0]);
			await fireEvent.input(await screen.findByRole('textbox', { name: 'Follow-up title' }), {
				target: { value: 'Call about leave' }
			});
			await fireEvent.click(screen.getAllByRole('button', { name: /^Note for .*Young/ })[0]);
			await screen.findByText('Discard what you typed?');
		}

		it('keeps the first composer and its text, and drops the request, on Keep editing', async () => {
			await typeInSmithComposer();
			await fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));

			expect((screen.getByRole('textbox', { name: 'Follow-up title' }) as HTMLInputElement).value).toBe(
				'Call about leave'
			);
			await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
			await fireEvent.click(await screen.findByRole('button', { name: 'Discard' }));
			await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		});
	});

	describe('peek panel', () => {
		const realMatchMedia = window.matchMedia;

		function viewport(width: number) {
			vi.stubGlobal('matchMedia', (query: string) => {
				const minWidth = Number(/min-width:\s*(\d+)px/.exec(query)?.[1]);
				if (!minWidth) return realMatchMedia.call(window, query);
				return {
					matches: width >= minWidth,
					media: query,
					addEventListener: () => {},
					removeEventListener: () => {}
				} as unknown as MediaQueryList;
			});
		}

		function peekCtx() {
			personnelStore.load(
				[personnel[0], { ...makePerson(2), lastName: 'Young', clinicRole: 'Driver', slug: 'young-test' }],
				'org-1'
			);
			const reads: { personnelId: string; section: RosterPeekSection; reply: PromiseWithResolvers<RosterPeekRead> }[] =
				[];
			const peek = new RosterPeek('org-1', {
				browseDelayMs: 0,
				readSection: (_orgId, personnelId, section) => {
					const reply = Promise.withResolvers<RosterPeekRead>();
					reads.push({ personnelId, section, reply });
					return reply.promise;
				}
			});
			const answer = async (personnelId: string, section: RosterPeekSection, read: RosterPeekRead | Error) => {
				const call = reads.findLast((entry) => entry.personnelId === personnelId && entry.section === section);
				if (read instanceof Error) call?.reply.reject(read);
				else call?.reply.resolve(read);
				await waitFor(() => {});
			};
			const ctx = makeCtx({
				peek,
				canViewAvailability: true,
				canManagePersonnelRecord: () => true,
				canReadPersonnelDetails: true,
				canOpenPersonnelDetail: () => true,
				personnelRecordAffordance: () => allowedAffordance()
			});
			return { ctx, reads, answer };
		}

		const panel = () => screen.getByRole('complementary', { name: 'Preview of SGT Jane Smith' });

		it("checks off a follow-up in place, then refreshes that Person's row", async () => {
			viewport(1440);
			const { ctx, answer } = peekCtx();
			const refresh = vi.spyOn(ctx.signals, 'refresh').mockResolvedValue();
			const fetchMock = vi.fn(async () => new Response(JSON.stringify({ status: 'completed' }), { status: 200 }));
			vi.stubGlobal('fetch', fetchMock);
			render(PersonnelPageView, { props: { ctx } });
			await fireEvent.click(screen.getByRole('row', { name: 'Open SGT Smith, Jane' }));
			await answer('person-1', 'followUps', {
				state: 'ready',
				value: {
					followUps: [
						{
							id: 'f1',
							title: 'Turn in TA-50 shortage list',
							notes: '',
							status: 'open',
							dueDate: '2026-10-02',
							createdAt: '2026-09-28T10:00:00Z',
							createdBy: 'SFC Whitaker',
							completedAt: null,
							completedBy: null
						}
					],
					total: 1
				}
			} as RosterPeekRead);
			const preview = within(panel());
			expect(preview.getByText('Overdue 4 days')).toBeTruthy();

			await fireEvent.click(preview.getByRole('checkbox', { name: 'Complete Turn in TA-50 shortage list' }));

			await waitFor(() => expect(refresh).toHaveBeenCalledExactlyOnceWith(['person-1']));
			expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
				'/org/org-1/api/personnel/person-1/follow-ups/f1',
				expect.objectContaining({ method: 'PATCH' })
			);
			expect(preview.getByRole('checkbox', { name: 'Reopen Turn in TA-50 shortage list' })).toBeTruthy();
		});

		const openFollowUp = {
			id: 'f1',
			title: 'Turn in TA-50 shortage list',
			notes: '',
			status: 'open',
			dueDate: '2026-10-02',
			createdAt: '2026-09-28T10:00:00Z',
			createdBy: 'SFC Whitaker',
			completedAt: null,
			completedBy: null
		};

		it('shows the saved follow-up when the Person is browsed away from and back to before the write finishes', async () => {
			viewport(1440);
			const { ctx, reads, answer } = peekCtx();
			const patch = Promise.withResolvers<Response>();
			vi.spyOn(ctx.signals, 'refresh').mockResolvedValue();
			vi.stubGlobal(
				'fetch',
				vi.fn(() => patch.promise)
			);
			render(PersonnelPageView, { props: { ctx } });
			const smith = screen.getByRole('row', { name: 'Open SGT Smith, Jane' });
			await fireEvent.click(smith);
			await answer('person-1', 'followUps', {
				state: 'ready',
				value: { followUps: [openFollowUp], total: 1 }
			} as RosterPeekRead);
			await fireEvent.click(within(panel()).getByRole('checkbox', { name: 'Complete Turn in TA-50 shortage list' }));

			await fireEvent.keyDown(smith, { key: 'j' });
			await screen.findByRole('complementary', { name: 'Preview of SGT Test Young' });
			await fireEvent.keyDown(document.activeElement!, { key: 'k' });
			await screen.findByRole('complementary', { name: 'Preview of SGT Jane Smith' });
			expect(within(panel()).getByRole('checkbox', { name: 'Complete Turn in TA-50 shortage list' })).toBeTruthy();
			await waitFor(() => expect(reads.filter((read) => read.personnelId === 'person-1')).toHaveLength(9));

			patch.resolve(new Response(JSON.stringify({ status: 'completed' }), { status: 200 }));

			await waitFor(() => expect(reads.filter((read) => read.personnelId === 'person-1')).toHaveLength(10));
			expect(reads.at(-1)).toMatchObject({ personnelId: 'person-1', section: 'followUps' });
			await answer('person-1', 'followUps', { state: 'ready', value: { followUps: [], total: 0 } } as RosterPeekRead);
			expect(within(panel()).getByText('No open follow-ups.')).toBeTruthy();
		});

		it('does nothing after the user leaves the Organization while a follow-up is saving', async () => {
			viewport(1440);
			const { ctx, answer } = peekCtx();
			const patch = Promise.withResolvers<Response>();
			const refresh = vi.spyOn(ctx.signals, 'refresh').mockResolvedValue();
			const invalidate = vi.spyOn(ctx.peek, 'invalidate');
			vi.stubGlobal(
				'fetch',
				vi.fn(() => patch.promise)
			);
			render(PersonnelPageView, { props: { ctx } });
			await fireEvent.click(screen.getByRole('row', { name: 'Open SGT Smith, Jane' }));
			await answer('person-1', 'followUps', {
				state: 'ready',
				value: { followUps: [openFollowUp], total: 1 }
			} as RosterPeekRead);
			await fireEvent.click(within(panel()).getByRole('checkbox', { name: 'Complete Turn in TA-50 shortage list' }));

			endOrganizationLifetime();
			patch.resolve(new Response(JSON.stringify({ status: 'completed' }), { status: 200 }));
			await waitFor(() => {});
			await new Promise((resolve) => setTimeout(resolve, 0));

			expect(refresh).not.toHaveBeenCalled();
			expect(invalidate).not.toHaveBeenCalled();
		});
	});

	describe('bulk selection', () => {
		const young = () => ({ ...makePerson(2), lastName: 'Young', slug: 'young-test' });
		const adams = () => ({ ...makePerson(3), lastName: 'Adams', groupId: 'group-2', groupName: 'Bravo' });
		const checkbox = (name: string) => screen.getByRole('checkbox', { name });

		beforeEach(() => personnelStore.load([personnel[0], young(), adams()], 'org-1'));

		it('keeps a selection through search, says how many it hides and warns before archiving them', async () => {
			render(PersonnelPageView, { props: { ctx: bulkCtx() } });
			await selectBulkPersonnel(['Select SGT Smith, Jane', 'Select SGT Young, Test']);

			await fireEvent.input(screen.getByRole('searchbox', { name: 'Search by name, rank, MOS, role, or group' }), {
				target: { value: 'Young' }
			});

			const bar = screen.getByRole('toolbar', { name: 'Selected people' });
			expect(bar.textContent?.replace(/\s+/g, ' ')).toContain('2 selected · 1 hidden by search');
			await fireEvent.click(archiveButton());
			const dialog = await screen.findByRole('alertdialog');
			expect(dialog.textContent).toContain('Archive 2 personnel?');
			expect(dialog.textContent).toContain('This includes 1 person your search hides.');
		});

		it('offers each bulk action only to a viewer who holds its permission', async () => {
			const view = render(PersonnelPageView, {
				props: {
					ctx: bulkCtx({ canExportPersonnelRecord: () => false, canArchivePersonnelRecord: () => false })
				}
			});
			await selectBulkPersonnel(['Select SGT Smith, Jane']);
			const titles = () =>
				bulkBar()
					.getAllByRole('button')
					.map((button) => button.getAttribute('title'));
			expect(titles()).toEqual([
				'Follow-up for each',
				'Add note',
				'Set field…',
				'Move to Group',
				'Clear selection (Esc)'
			]);
			view.unmount();

			render(PersonnelPageView, {
				props: {
					ctx: bulkCtx({ canManagePersonnelRecord: () => false, canArchivePersonnelRecord: () => false })
				}
			});
			await selectBulkPersonnel(['Select SGT Smith, Jane']);
			expect(titles()).toEqual(['Export', 'Clear selection (Esc)']);
		});

		it('adds one follow-up for each selected Person in one request and refreshes only their signals', async () => {
			const fetchMock = vi
				.fn()
				.mockResolvedValue(
					Response.json({ writtenIds: ['person-1', 'person-2'], unavailableIds: [] }, { status: 201 })
				);
			vi.stubGlobal('fetch', fetchMock);
			const ctx = bulkCtx({
				canManagePersonnelRecord: (person: Personnel) => person.id !== 'person-3'
			});
			const refresh = vi.spyOn(ctx.signals, 'refresh').mockResolvedValue(undefined);
			render(PersonnelPageView, { props: { ctx } });
			await fireEvent.click(checkbox('Select everyone shown'));

			await fireEvent.click(bulkBar().getByRole('button', { name: 'Follow-up for each' }));
			const dialog = await screen.findByRole('dialog', { name: 'Add to log for 2 people' });
			expect(within(dialog).queryByText('Already open')).toBeNull();
			await fireEvent.input(within(dialog).getByPlaceholderText('What needs to happen?'), {
				target: { value: 'Turn in CIF hand receipt' }
			});
			await fireEvent.click(within(dialog).getByRole('button', { name: 'Add follow-up' }));

			await waitFor(() => expect(toastSuccessMock).toHaveBeenCalledTimes(1));
			expect(toastSuccessMock.mock.calls[0][0]).toBe('Follow-up added for 2 people · 1 person skipped');
			expect(fetchMock).toHaveBeenCalledTimes(1);
			const [url, init] = fetchMock.mock.calls[0];
			expect(url).toBe('/org/org-1/api/personnel/follow-ups/batch');
			expect(JSON.parse(String(init.body)).personnelIds).toEqual(['person-1', 'person-2']);
			expect(refresh).toHaveBeenCalledExactlyOnceWith(['person-1', 'person-2']);
			await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
		});

		it('moves the selected People to the chosen Group in one request and rereads their signals', async () => {
			const fetchMock = vi.fn().mockResolvedValue(
				Response.json({
					movedIds: ['person-1', 'person-2'],
					unavailableIds: [],
					previousGroupIds: { 'person-1': 'group-1', 'person-2': 'group-1' }
				})
			);
			vi.stubGlobal('fetch', fetchMock);
			const ctx = bulkCtx();
			const refresh = vi.spyOn(ctx.signals, 'refresh').mockResolvedValue(undefined);
			render(PersonnelPageView, { props: { ctx } });
			await selectBulkPersonnel(['Select SGT Smith, Jane', 'Select SGT Young, Test']);

			await fireEvent.keyDown(bulkBar().getByRole('button', { name: 'Move to Group' }), { key: 'Enter' });
			const menu = await screen.findByRole('menu');
			expect(
				within(menu)
					.getAllByRole('menuitem')
					.map((item) => item.textContent?.trim())
			).toEqual(['Alpha', 'Bravo', 'Unassigned']);
			await fireEvent.click(within(menu).getByRole('menuitem', { name: 'Bravo' }));

			await waitFor(() => expect(toastSuccessMock).toHaveBeenCalledTimes(1));
			expect(toastSuccessMock.mock.calls[0][0]).toBe('Moved 2 people to Bravo');
			expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({
				personnelIds: ['person-1', 'person-2'],
				groupId: 'group-2'
			});
			expect(personnelStore.getById('person-1')?.groupName).toBe('Bravo');
			expect(refresh).toHaveBeenCalledExactlyOnceWith(['person-1', 'person-2']);
		});

		describe('Undo after Move to Group', () => {
			const moveToBravo = async (names: string[]) => {
				await selectBulkPersonnel(names);
				await fireEvent.keyDown(bulkBar().getByRole('button', { name: 'Move to Group' }), { key: 'Enter' });
				await fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Bravo' }));
				await waitFor(() => expect(toastSuccessMock).toHaveBeenCalledTimes(1));
			};
			const undoOffered = () => toastSuccessMock.mock.calls[0][1] as { duration: number; action?: { onClick(): void } };

			it('puts back only the People the move changed, reports the ones that changed since and rereads their signals', async () => {
				const fetchMock = vi
					.fn()
					.mockResolvedValueOnce(
						Response.json({
							movedIds: ['person-1', 'person-2', 'person-3'],
							unavailableIds: [],
							previousGroupIds: { 'person-1': 'group-1', 'person-2': 'group-1' }
						})
					)
					.mockResolvedValueOnce(Response.json({ restoredIds: ['person-1'], changedIds: ['person-2'] }));
				vi.stubGlobal('fetch', fetchMock);
				const ctx = bulkCtx();
				const refresh = vi.spyOn(ctx.signals, 'refresh').mockResolvedValue(undefined);
				render(PersonnelPageView, { props: { ctx } });

				await moveToBravo(['Select SGT Smith, Jane', 'Select SGT Young, Test', 'Select SGT Adams, Test']);
				expect(undoOffered().duration).toBe(10_000);
				undoOffered().action?.onClick();

				await waitFor(() => expect(toastSuccessMock).toHaveBeenCalledTimes(2));
				const [url, init] = fetchMock.mock.calls[1];
				expect(url).toBe('/org/org-1/api/personnel/group-membership/undo');
				expect(JSON.parse(String(init.body))).toEqual({
					moves: [
						{ personnelId: 'person-1', fromGroupId: 'group-2', toGroupId: 'group-1' },
						{ personnelId: 'person-2', fromGroupId: 'group-2', toGroupId: 'group-1' }
					]
				});
				expect(personnelStore.getById('person-1')).toMatchObject({ groupId: 'group-1', groupName: 'Alpha' });
				expect(personnelStore.getById('person-2')).toMatchObject({ groupId: 'group-2', groupName: 'Bravo' });
				expect(personnelStore.getById('person-3')).toMatchObject({ groupId: 'group-2', groupName: 'Bravo' });
				expect(refresh.mock.calls).toEqual([[['person-1', 'person-2']], [['person-1']]]);
				expect(toastSuccessMock.mock.calls[1][1].description).toEqual(expect.any(String));
			});

			it('puts a Person back in the Group the server moved them from when the roster showed an older one', async () => {
				const fetchMock = vi
					.fn()
					.mockResolvedValueOnce(
						Response.json({ movedIds: ['person-1'], unavailableIds: [], previousGroupIds: { 'person-1': null } })
					)
					.mockResolvedValueOnce(Response.json({ restoredIds: ['person-1'], changedIds: [] }));
				vi.stubGlobal('fetch', fetchMock);
				render(PersonnelPageView, { props: { ctx: bulkCtx() } });

				await moveToBravo(['Select SGT Smith, Jane']);
				undoOffered().action?.onClick();

				await waitFor(() => expect(toastSuccessMock).toHaveBeenCalledTimes(2));
				expect(JSON.parse(String(fetchMock.mock.calls[1][1].body))).toEqual({
					moves: [{ personnelId: 'person-1', fromGroupId: 'group-2', toGroupId: null }]
				});
				expect(personnelStore.getById('person-1')).toMatchObject({ groupId: null, groupName: '' });
			});

			it('sends nothing and says nothing when Undo is pressed after the Organization was left', async () => {
				const fetchMock = vi
					.fn()
					.mockResolvedValue(
						Response.json({ movedIds: ['person-1'], unavailableIds: [], previousGroupIds: { 'person-1': 'group-1' } })
					);
				vi.stubGlobal('fetch', fetchMock);
				render(PersonnelPageView, { props: { ctx: bulkCtx() } });
				await moveToBravo(['Select SGT Smith, Jane']);

				endOrganizationLifetime();
				undoOffered().action?.onClick();
				await new Promise((resolve) => setTimeout(resolve, 0));

				expect(fetchMock).toHaveBeenCalledTimes(1);
				expect(toastSuccessMock).toHaveBeenCalledTimes(1);
				expect(toastWarningMock).not.toHaveBeenCalled();
				expect(toastErrorMock).not.toHaveBeenCalled();
				expect(personnelStore.getById('person-1')?.groupName).toBe('Bravo');
			});

			it('writes nothing when the Organization is left while the Undo request runs', async () => {
				const undoReply = deferred<Response>();
				vi.stubGlobal(
					'fetch',
					vi
						.fn()
						.mockResolvedValueOnce(
							Response.json({ movedIds: ['person-1'], unavailableIds: [], previousGroupIds: { 'person-1': 'group-1' } })
						)
						.mockReturnValueOnce(undoReply.promise)
				);
				const ctx = bulkCtx();
				const refresh = vi.spyOn(ctx.signals, 'refresh').mockResolvedValue(undefined);
				render(PersonnelPageView, { props: { ctx } });
				await moveToBravo(['Select SGT Smith, Jane']);

				undoOffered().action?.onClick();
				endOrganizationLifetime();
				undoReply.resolve(Response.json({ restoredIds: ['person-1'], changedIds: [] }));
				await new Promise((resolve) => setTimeout(resolve, 0));

				expect(personnelStore.getById('person-1')?.groupName).toBe('Bravo');
				expect(refresh).toHaveBeenCalledTimes(1);
				expect(toastSuccessMock).toHaveBeenCalledTimes(1);
			});

			it('reports a refused Undo with its reason and keeps the move', async () => {
				vi.stubGlobal(
					'fetch',
					vi
						.fn()
						.mockResolvedValueOnce(
							Response.json({ movedIds: ['person-1'], unavailableIds: [], previousGroupIds: { 'person-1': 'group-1' } })
						)
						.mockResolvedValueOnce(Response.json({ message: 'Not allowed' }, { status: 403 }))
				);
				render(PersonnelPageView, { props: { ctx: bulkCtx() } });
				await moveToBravo(['Select SGT Smith, Jane']);

				undoOffered().action?.onClick();

				await waitFor(() => expect(toastErrorMock).toHaveBeenCalledTimes(1));
				expect(toastErrorMock.mock.calls[0][1].description).toBe('Not allowed');
				expect(personnelStore.getById('person-1')?.groupName).toBe('Bravo');
			});
		});

		it('says nothing and rereads nothing when a note finishes after the Organization was left', async () => {
			const reply = deferred<Response>();
			vi.stubGlobal('fetch', vi.fn().mockReturnValue(reply.promise));
			const ctx = bulkCtx();
			const refresh = vi.spyOn(ctx.signals, 'refresh').mockResolvedValue(undefined);
			render(PersonnelPageView, { props: { ctx } });
			await selectBulkPersonnel(['Select SGT Smith, Jane']);

			await fireEvent.click(bulkBar().getByRole('button', { name: 'Follow-up for each' }));
			const dialog = await screen.findByRole('dialog', { name: 'Add to log for 1 person' });
			await fireEvent.input(within(dialog).getByPlaceholderText('What needs to happen?'), {
				target: { value: 'Turn in CIF hand receipt' }
			});
			await fireEvent.click(within(dialog).getByRole('button', { name: 'Add follow-up' }));
			endOrganizationLifetime();
			reply.resolve(Response.json({ writtenIds: ['person-1'], unavailableIds: [] }, { status: 201 }));
			await new Promise((resolve) => setTimeout(resolve, 0));

			expect(toastSuccessMock).not.toHaveBeenCalled();
			expect(toastWarningMock).not.toHaveBeenCalled();
			expect(refresh).not.toHaveBeenCalled();
		});
	});

	it('archives selected personnel from the bulk bar after confirmation', async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValue(batchResponse({ archivedIds: ['person-1'], approvalRequestedIds: [], errors: [] }));
		vi.stubGlobal('fetch', fetchMock);
		render(PersonnelPageView, { props: { ctx: archiveCtx() } });

		await selectBulkPersonnel(['Select SGT Smith, Jane']);
		await submitBulkSelection();

		await waitFor(() =>
			expect(fetchMock).toHaveBeenCalledWith('/org/org-1/api/personnel/archive-batch', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ ids: ['person-1'] })
			})
		);
		await waitFor(() => expect(invalidateMock).toHaveBeenCalledWith('app:personnel-data'));
		expect(screen.queryByText('Smith, Jane')).toBeNull();
		expect(screen.queryByRole('toolbar', { name: 'Selected people' })).toBeNull();
	});

	describe('Undo after archiving from the bulk bar', () => {
		const undoReply = { restoredIds: ['person-1'], changedIds: [], withdrawnRequestIds: [], reviewedRequestIds: [] };

		it('offers one Undo for what was archived and requested, and sends the token it was given', async () => {
			const fetchMock = vi
				.fn()
				.mockResolvedValueOnce(
					batchResponse({ archivedIds: ['person-1'], approvalRequestedIds: [], errors: [], undo: 'token-1' })
				)
				.mockResolvedValueOnce(batchResponse(undoReply));
			vi.stubGlobal('fetch', fetchMock);
			render(PersonnelPageView, { props: { ctx: archiveCtx() } });
			await selectBulkPersonnel(['Select SGT Smith, Jane']);
			await submitBulkSelection();
			await waitFor(() => expect(toastSuccessMock).toHaveBeenCalledTimes(1));

			const offered = toastSuccessMock.mock.calls[0][1] as { duration: number; action: { onClick(): void } };
			expect(offered.duration).toBe(10_000);
			expect(toastInfoMock).not.toHaveBeenCalled();
			invalidateMock.mockClear();
			invalidateMock.mockImplementationOnce(async () => personnelStore.load(personnel, 'org-1'));
			offered.action.onClick();

			await waitFor(() => expect(toastSuccessMock).toHaveBeenCalledTimes(2));
			expect(fetchMock.mock.calls[1][0]).toBe('/org/org-1/api/personnel/archive-batch/undo');
			expect(JSON.parse(String(fetchMock.mock.calls[1][1].body))).toEqual({ token: 'token-1' });
			expect(invalidateMock).toHaveBeenCalledWith('app:personnel-data');
			expect(await screen.findByText('Smith, Jane')).toBeTruthy();
		});
	});

	it.each(['response', 'transport', 'json', 'null'] as const)(
		'retains the same selection for explicit retry after an unconfirmed %s outcome',
		async (failure) => {
			const fetchMock = vi.fn();
			if (failure === 'transport') fetchMock.mockRejectedValueOnce(new Error('offline'));
			else
				fetchMock.mockResolvedValueOnce({
					ok: failure !== 'response',
					json:
						failure === 'json'
							? async () => {
									throw new Error('invalid JSON');
								}
							: async () => null
				});
			fetchMock.mockResolvedValueOnce(
				batchResponse({ archivedIds: ['person-1'], approvalRequestedIds: [], errors: [] })
			);
			vi.stubGlobal('fetch', fetchMock);
			render(PersonnelPageView, { props: { ctx: archiveCtx() } });
			await selectBulkPersonnel(['Select SGT Smith, Jane']);
			await submitBulkSelection();
			await waitFor(() => expect(toastErrorMock).toHaveBeenCalledTimes(1));
			expect(screen.getByRole('checkbox', { name: 'Select SGT Smith, Jane' }).getAttribute('aria-checked')).toBe(
				'true'
			);
			expect(screen.getByText('Smith, Jane')).toBeTruthy();
			expect(invalidateMock).not.toHaveBeenCalled();
			expect(toastSuccessMock).not.toHaveBeenCalled();
			expect(fetchMock).toHaveBeenCalledTimes(1);
			await waitFor(() => expect(archiveButton()).toHaveProperty('disabled', false));
			await submitBulkSelection();
			await waitFor(() => expect(toastSuccessMock).toHaveBeenCalledTimes(1));
			expect(submittedIds(fetchMock)).toEqual([['person-1'], ['person-1']]);
		}
	);

	it.each(['archived', 'approval'] as const)(
		'retries only the failed target after a partial %s acknowledgement',
		async (outcome) => {
			personnelStore.load([personnel[0], makePerson(2)], 'org-1');
			const fetchMock = vi
				.fn()
				.mockResolvedValueOnce(
					batchResponse({
						archivedIds: outcome === 'archived' ? ['person-1'] : [],
						approvalRequestedIds: outcome === 'approval' ? ['person-1'] : [],
						errors: [{ id: 'person-2', message: 'per-record failure' }]
					})
				)
				.mockResolvedValueOnce(batchResponse({ archivedIds: [], approvalRequestedIds: ['person-2'], errors: [] }));
			vi.stubGlobal('fetch', fetchMock);
			render(PersonnelPageView, { props: { ctx: archiveCtx() } });
			await selectBulkPersonnel(['Select SGT Smith, Jane', 'Select SGT Soldier002, Test']);
			await submitBulkSelection();
			await waitFor(() => expect(invalidateMock).toHaveBeenCalledExactlyOnceWith('app:personnel-data'));
			await waitFor(() => expect(archiveButton()).toHaveProperty('disabled', false));
			expect(bulkBar().getByText('1 selected')).toBeTruthy();
			if (outcome === 'archived') expect(screen.queryByText('Smith, Jane')).toBeNull();
			else
				expect(screen.getByRole('checkbox', { name: 'Select SGT Smith, Jane' }).getAttribute('aria-checked')).toBe(
					'false'
				);
			await submitBulkSelection();
			await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
			expect(submittedIds(fetchMock)).toEqual([['person-1', 'person-2'], ['person-2']]);
		}
	);

	it('removes acknowledged IDs before refresh and reports readback failure without repeating completed archives', async () => {
		personnelStore.load([personnel[0], makePerson(2)], 'org-1');
		const refresh = deferred<void>();
		invalidateMock.mockReturnValueOnce(refresh.promise);
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(
				batchResponse({
					archivedIds: ['person-1'],
					approvalRequestedIds: [],
					errors: [{ id: 'person-2', message: 'blocked' }]
				})
			)
			.mockResolvedValueOnce(batchResponse({ archivedIds: ['person-2'], approvalRequestedIds: [], errors: [] }));
		vi.stubGlobal('fetch', fetchMock);
		render(PersonnelPageView, { props: { ctx: archiveCtx() } });
		await selectBulkPersonnel(['Select SGT Smith, Jane', 'Select SGT Soldier002, Test']);
		await submitBulkSelection();
		await waitFor(() => expect(invalidateMock).toHaveBeenCalledExactlyOnceWith('app:personnel-data'));
		expect(screen.queryByText('Smith, Jane')).toBeNull();
		expect(screen.getByRole('checkbox', { name: 'Select SGT Soldier002, Test' }).getAttribute('aria-checked')).toBe(
			'true'
		);
		expect(archiveButton()).toHaveProperty('disabled', true);
		refresh.reject(new Error('refresh unavailable'));
		await waitFor(() => expect(toastWarningMock).toHaveBeenCalledTimes(1));
		await waitFor(() => expect(archiveButton()).toHaveProperty('disabled', false));
		await submitBulkSelection();
		await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
		expect(submittedIds(fetchMock)).toEqual([['person-1', 'person-2'], ['person-2']]);
	});

	it('keeps an acknowledged approval target active and out of selection when refresh fails', async () => {
		invalidateMock.mockRejectedValueOnce(new Error('readback unavailable'));
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue(batchResponse({ archivedIds: [], approvalRequestedIds: ['person-1'], errors: [] }))
		);
		render(PersonnelPageView, { props: { ctx: archiveCtx() } });
		await selectBulkPersonnel(['Select SGT Smith, Jane']);
		await submitBulkSelection();
		await waitFor(() => expect(toastWarningMock).toHaveBeenCalledTimes(1));
		expect(toastInfoMock).toHaveBeenCalledTimes(1);
		expect(toastErrorMock).not.toHaveBeenCalled();
		expect(screen.getByText('Smith, Jane')).toBeTruthy();
		expect(screen.queryByRole('toolbar', { name: 'Selected people' })).toBeNull();
	});

	it.each(['success', 'response', 'transport'] as const)(
		'discards a held %s outcome after disposal and preserves another Organization’s pending selection',
		async (outcome) => {
			const oldRequest = deferred<ReturnType<typeof batchResponse>>();
			const newRequest = deferred<ReturnType<typeof batchResponse>>();
			const fetchMock = vi.fn().mockReturnValueOnce(oldRequest.promise).mockReturnValueOnce(newRequest.promise);
			vi.stubGlobal('fetch', fetchMock);
			const oldView = render(PersonnelPageView, { props: { ctx: archiveCtx() } });
			await selectBulkPersonnel(['Select SGT Smith, Jane']);
			await submitBulkSelection();
			await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
			oldView.unmount();
			personnelStore.load([personnel[0]], 'org-2');
			render(PersonnelPageView, { props: { ctx: archiveCtx('org-2') } });
			await selectBulkPersonnel(['Select SGT Smith, Jane']);
			await submitBulkSelection();
			await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
			if (outcome === 'transport') oldRequest.reject(new Error('old transport failed'));
			else
				oldRequest.resolve(
					outcome === 'response'
						? { ok: false, json: async () => null }
						: batchResponse({ archivedIds: ['person-1'], approvalRequestedIds: [], errors: [] })
				);
			await new Promise((resolve) => setTimeout(resolve, 0));
			expect(invalidateMock).not.toHaveBeenCalled();
			expect(toastSuccessMock).not.toHaveBeenCalled();
			expect(toastInfoMock).not.toHaveBeenCalled();
			expect(toastErrorMock).not.toHaveBeenCalled();
			expect(toastWarningMock).not.toHaveBeenCalled();
			expect(personnelStore.getById('person-1')).toBeTruthy();
			const currentDialog = screen.getByRole('alertdialog');
			expect(within(currentDialog).getByRole('button', { name: /Archive/ })).toHaveProperty('disabled', true);
			newRequest.resolve(batchResponse({ archivedIds: [], approvalRequestedIds: ['person-1'], errors: [] }));
			await waitFor(() => expect(toastInfoMock).toHaveBeenCalledTimes(1));
			expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
				'/org/org-1/api/personnel/archive-batch',
				'/org/org-2/api/personnel/archive-batch'
			]);
		}
	);

	it('suppresses late feedback and mutation when the current Organization changes before a held response completes', async () => {
		const request = deferred<ReturnType<typeof batchResponse>>();
		const fetchMock = vi.fn().mockReturnValue(request.promise);
		vi.stubGlobal('fetch', fetchMock);
		const view = render(PersonnelPageView, { props: { ctx: archiveCtx() } });
		await selectBulkPersonnel(['Select SGT Smith, Jane']);
		await submitBulkSelection();
		await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
		await view.rerender({ ctx: archiveCtx('org-2') });
		request.resolve(batchResponse({ archivedIds: ['person-1'], approvalRequestedIds: [], errors: [] }));
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(personnelStore.getById('person-1')).toBeTruthy();
		expect(toastSuccessMock).not.toHaveBeenCalled();
		expect(invalidateMock).not.toHaveBeenCalled();
	});
});
