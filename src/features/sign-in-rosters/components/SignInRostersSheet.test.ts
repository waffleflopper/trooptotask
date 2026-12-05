// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockAutoTable } = vi.hoisted(() => ({ mockAutoTable: vi.fn() }));

vi.mock('jspdf', () => ({
	jsPDF: vi.fn(function (this: Record<string, unknown>) {
		this.internal = { pageSize: { getWidth: () => 612 } };
		this.save = vi.fn();
		this.text = vi.fn();
		this.setFontSize = vi.fn();
	})
}));
vi.mock('jspdf-autotable', () => ({ default: mockAutoTable }));

import SignInRostersSheet from './SignInRostersSheet.svelte';
import type { Personnel } from '$features/personnel/contracts';
import type { SignInRoster } from '../sign-in-rosters.types';
import { NESTED_GROUPS } from '$lib/test-support/nestedGroups';

function person(overrides: Partial<Personnel>): Personnel {
	return {
		id: 'person-1',
		rank: 'SGT',
		lastName: 'Smith',
		firstName: 'Alex',
		mos: '11B',
		clinicRole: '',
		groupId: 'group-1',
		groupName: 'Alpha',
		...overrides
	};
}

const personnel: Personnel[] = [
	person({ id: 'p1', lastName: 'Able', mos: '68W', clinicRole: 'Medic', groupId: 'group-1', groupName: 'Alpha' }),
	person({ id: 'p2', lastName: 'Baker', mos: '68W', clinicRole: 'Driver', groupId: 'group-2', groupName: 'Bravo' }),
	person({ id: 'p3', lastName: 'Cole', mos: '11B', clinicRole: 'Medic', groupId: 'group-1', groupName: 'Alpha' })
];
const groups = [
	{ id: 'group-1', name: 'Alpha', sortOrder: 0, parentId: null, depth: 1 as const },
	{ id: 'group-2', name: 'Bravo', sortOrder: 1, parentId: null, depth: 1 as const }
];
const SAVED_SCAN = 'org-1/sign-in-rosters/roster-1/signed-roster.pdf';
const pdf = () => new File(['%PDF'], 'signed-roster.pdf', { type: 'application/pdf' });

function roster(overrides: Partial<SignInRoster> = {}): SignInRoster {
	return {
		id: 'roster-1',
		title: 'Morning Formation',
		rosterDate: '2026-03-28',
		blankDate: false,
		separateByGroup: false,
		sortBy: 'alphabetical',
		personnelSnapshot: [{ id: 'p1', rank: 'SGT', lastName: 'Able', firstName: 'Alex', group: 'Alpha' }],
		filterConfig: { groups: [], ranks: [], mos: [], roles: [] },
		signedFilePath: null,
		createdBy: 'user-1',
		createdAt: '2026-03-28T12:00:00.000Z',
		...overrides
	};
}

function json(data: unknown, ok = true, status = ok ? 200 : 500): Response {
	return { ok, status, json: vi.fn().mockResolvedValue(data) } as unknown as Response;
}

function unsignedIn(rosters: SignInRoster[]) {
	return rosters.filter((saved) => !saved.signedFilePath).length;
}

function listFetch(rosters: SignInRoster[], total = rosters.length) {
	return vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
		(init?.method ?? 'GET') === 'GET' ? json({ rosters, total, unsigned: unsignedIn(rosters) }) : json({})
	);
}

function renderSheet(canEdit = true) {
	return render(SignInRostersSheet, {
		props: { orgId: 'org-1', orgName: 'C Co', personnel, groups, pinnedGroupIds: [], canEdit, onClose: vi.fn() }
	});
}

function headerCounts() {
	const id = screen.getByRole('dialog').getAttribute('aria-describedby');
	const description = id ? document.getElementById(id) : null;
	return (description?.textContent?.match(/\d+/g) ?? []).map(Number);
}

function previewedNames() {
	const preview = screen.getByTestId('roster-print-preview');
	return [...preview.querySelectorAll('tbody tr')].flatMap((row) => {
		const cells = row.querySelectorAll('td');
		return cells.length === 4 ? [cells[2].textContent?.trim() ?? ''] : [];
	});
}

async function openNewRoster() {
	await fireEvent.click(await screen.findByRole('button', { name: 'New roster' }));
	return screen.findByRole('heading', { name: 'New sign-in roster' });
}

async function choose(filter: string, option: string) {
	const input = screen.getByRole('combobox', { name: filter });
	await fireEvent.focus(input);
	await fireEvent.click(await screen.findByRole('option', { name: option }));
}

describe('SignInRostersSheet Group filter on nested Groups', () => {
	const nestedPersonnel = [
		person({ id: 'n1', lastName: 'Hale', groupId: 'platoon', groupName: '1st Platoon' }),
		person({ id: 'n2', lastName: 'Irwin', groupId: 'squad', groupName: '2nd Squad' }),
		person({ id: 'n3', lastName: 'Jones', groupId: 'alpha', groupName: 'Alpha Team' }),
		person({ id: 'n4', lastName: 'Kemp', groupId: 'other-squad', groupName: '3rd Squad' }),
		person({ id: 'n5', lastName: 'Lowe', groupId: 'other-platoon', groupName: '2nd Platoon' })
	];

	function renderNested(catalog: typeof NESTED_GROUPS) {
		vi.stubGlobal('fetch', listFetch([]));
		return render(SignInRostersSheet, {
			props: {
				orgId: 'org-1',
				orgName: 'C Co',
				personnel: nestedPersonnel,
				groups: catalog,
				pinnedGroupIds: [],
				canEdit: true,
				onClose: vi.fn()
			}
		});
	}

	async function groupOptions() {
		await fireEvent.focus(screen.getByRole('combobox', { name: 'Group' }));
		const list = await screen.findByRole('listbox', { name: 'Group' });
		return within(list)
			.getAllByRole('option')
			.map((option) => option.textContent?.trim());
	}

	afterEach(() => {
		cleanup();
		vi.unstubAllGlobals();
	});

	it('offers a squad-scoped reader exactly that squad', async () => {
		renderNested(NESTED_GROUPS.filter((group) => ['squad', 'alpha', 'bravo'].includes(group.id)));
		await openNewRoster();

		expect(await groupOptions()).toEqual(['2nd Squad']);
	});

	it("takes in a platoon's HQ, squads and teams and leaves out the other platoon", async () => {
		renderNested(NESTED_GROUPS);
		await openNewRoster();

		await choose('Group', '1st Platoon');

		expect(previewedNames()).toEqual(['Hale, Alex', 'Irwin, Alex', 'Jones, Alex', 'Kemp, Alex']);
	});
});

describe('SignInRostersSheet list', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});
	afterEach(() => {
		cleanup();
		vi.unstubAllGlobals();
	});

	it('reprints a roster saved before MOS and Role filters existed from its saved snapshot', async () => {
		vi.stubGlobal(
			'fetch',
			listFetch([
				roster({
					filterConfig: { groups: [], ranks: ['SGT'] } as unknown as SignInRoster['filterConfig'],
					personnelSnapshot: [{ id: 'gone', rank: 'SGT', lastName: 'Prior', firstName: 'Person', group: 'Old Group' }]
				})
			])
		);
		renderSheet();

		await fireEvent.click(await screen.findByRole('button', { name: 'Reprint Morning Formation' }));

		await waitFor(() =>
			expect(mockAutoTable.mock.calls[0]?.[1].body).toEqual([
				[{ content: '1', styles: { halign: 'center' } }, 'SGT', 'Prior, Person', '']
			])
		);
	});

	it('attaches a PDF dropped on a row as that roster’s signed scan', async () => {
		const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
			String(input).endsWith('/roster-2/upload') && init?.method === 'POST'
				? json({ filePath: 'org-1/sign-in-rosters/roster-2/signed-roster.pdf' })
				: json({ rosters: [roster(), roster({ id: 'roster-2', title: 'Range safety brief' })], total: 2, unsigned: 2 })
		);
		vi.stubGlobal('fetch', fetchMock);
		renderSheet();
		const row = (await screen.findByText('Range safety brief')).closest('li') as HTMLElement;
		expect(headerCounts()).toEqual([2, 2]);

		await fireEvent.dragEnter(row, { dataTransfer: { types: ['Files'] } });
		await fireEvent.drop(row, { dataTransfer: { files: [pdf()], types: ['Files'] } });

		expect(await within(row).findByRole('button', { name: 'Signed scan' })).toBeTruthy();
		expect(headerCounts()).toEqual([2, 1]);
		const uploads = fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST');
		expect(uploads.map(([input]) => String(input))).toEqual(['/org/org-1/api/sign-in-rosters/roster-2/upload']);
		expect(uploads[0]?.[1]?.body).toBeInstanceOf(FormData);
		expect(
			within(screen.getByText('Morning Formation').closest('li')!).queryByRole('button', { name: 'Signed scan' })
		).toBeNull();
	});

	it('refuses a scan that is not a PDF without uploading it', async () => {
		const fetchMock = listFetch([roster()]);
		vi.stubGlobal('fetch', fetchMock);
		renderSheet();

		await fireEvent.change(await screen.findByLabelText('Signed scan file for Morning Formation'), {
			target: { files: [new File(['x'], 'scan.txt', { type: 'text/plain' })] }
		});

		expect((await screen.findByRole('alert')).textContent).toBe('Only PDF files are allowed.');
		expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
	});

	it('lets a read-only member open a signed scan but not attach one', async () => {
		vi.stubGlobal(
			'fetch',
			listFetch([roster({ signedFilePath: SAVED_SCAN }), roster({ id: 'roster-2', title: 'Range' })])
		);
		renderSheet(false);

		expect(await screen.findByRole('button', { name: 'Signed scan' })).toBeTruthy();
		expect(screen.queryByRole('button', { name: 'New roster' })).toBeNull();
		expect(screen.queryByRole('button', { name: 'Add signed scan' })).toBeNull();
		expect(screen.queryByLabelText(/Signed scan file for/)).toBeNull();
	});
});

describe('SignInRostersSheet new roster', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});
	afterEach(() => {
		cleanup();
		vi.unstubAllGlobals();
	});

	it('narrows the audience across filters and within one, and saves the choice with the people', async () => {
		const fetchMock = listFetch([]);
		vi.stubGlobal('fetch', fetchMock);
		renderSheet();
		await openNewRoster();
		expect(previewedNames()).toEqual(['Able, Alex', 'Baker, Alex', 'Cole, Alex']);

		await choose('MOS', '68W');
		expect(previewedNames()).toEqual(['Able, Alex', 'Baker, Alex']);
		await choose('Role', 'Medic');
		expect(previewedNames()).toEqual(['Able, Alex']);
		await choose('Role', 'Driver');
		expect(previewedNames()).toEqual(['Able, Alex', 'Baker, Alex']);

		await fireEvent.input(screen.getByLabelText('Title'), { target: { value: 'Medic skills' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Save and print' }));

		await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true));
		const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')!;
		expect(post[0]).toBe('/org/org-1/api/sign-in-rosters');
		const body = JSON.parse(String(post[1]?.body));
		expect(body.personnelIds).toEqual(['p1', 'p2']);
		expect(body.filterConfig).toEqual({ groups: [], ranks: [], mos: ['68W'], roles: ['Medic', 'Driver'] });
		expect(body.personnelSnapshot).toBeUndefined();
	});

	it('keeps the form and downloads nothing when the save is refused', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
				init?.method === 'POST'
					? json({ message: 'Personnel selection is limited to 500 personnel' }, false, 400)
					: json({ rosters: [], total: 0, unsigned: 0 })
			)
		);
		renderSheet();
		await openNewRoster();
		await fireEvent.input(screen.getByLabelText('Title'), { target: { value: 'Annual AT' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Save and print' }));

		expect((await screen.findByRole('alert')).textContent).toBe('Personnel selection is limited to 500 personnel');
		expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Annual AT');
		expect(mockAutoTable).not.toHaveBeenCalled();
	});
});
