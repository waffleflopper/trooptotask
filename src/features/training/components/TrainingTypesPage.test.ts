// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TrainingTypesPage from './TrainingTypesPage.svelte';
import { personnelRosterSnapshots } from '$features/personnel';
import { trainingRankCatalogStore } from '$features/training/stores/rankCatalog.svelte';
import { trainingTypesStore } from '$features/training/stores/trainingTypes.svelte';
import { personnelTrainingsStore } from '$features/training/stores/personnelTrainings.svelte';
import type { Personnel } from '$features/personnel/contracts';
import type { PersonnelTraining, TrainingType } from '$features/training/training.types';
import { endOrganizationLifetime } from '$lib/stores/core';
import { toastStore } from '$lib/stores/toast.svelte';

const { invalidateMock } = vi.hoisted(() => ({ invalidateMock: vi.fn() }));
vi.mock('$app/navigation', async (importOriginal) => ({
	...(await importOriginal<typeof import('$app/navigation')>()),
	invalidate: invalidateMock
}));

function accessFor(allowed: boolean, orgId = 'org-1') {
	return {
		orgId,
		orgUrlSegment: 'test-unit',
		affordanceForFeatureAction: () => ({
			allowed,
			visible: true,
			disabled: !allowed,
			reason: allowed ? 'allowed:capability' : 'denied:capability',
			explanation: '',
			decision: {}
		})
	} as unknown as import('../contracts').TrainingPageAccess;
}

const personnel = [
	{ id: 'p-1', rank: 'SGT', lastName: 'Smith', firstName: 'Jane', mos: '68W', clinicRole: 'Medic' },
	{ id: 'p-2', rank: 'SPC', lastName: 'Ortiz', firstName: 'Ana', mos: '88M', clinicRole: 'Driver' },
	{ id: 'p-3', rank: 'PFC', lastName: 'Brooks', firstName: 'Lee', mos: '88M', clinicRole: 'Driver' }
] as Personnel[];

const cpr: TrainingType = {
	id: 'type-1',
	name: 'CPR',
	description: 'Annual CPR',
	expirationMonths: 12,
	warningDaysYellow: 60,
	warningDaysOrange: 30,
	appliesToRoles: [],
	appliesToMos: [],
	appliesToRanks: [],
	excludedRoles: [],
	excludedMos: ['68W'],
	excludedRanks: [],
	color: '#22c55e',
	sortOrder: 0,
	expirationDateOnly: false,
	canBeExempted: true,
	exemptPersonnelIds: ['p-1'],
	isOptional: false,
	archivedAt: null
};

const license: TrainingType = {
	...cpr,
	id: 'type-2',
	name: 'Mil license',
	description: null,
	expirationMonths: 18,
	expirationDateOnly: true,
	warningDaysYellow: 75,
	warningDaysOrange: 25,
	appliesToRoles: ['Driver'],
	excludedMos: [],
	canBeExempted: false,
	exemptPersonnelIds: [],
	sortOrder: 1
};

const legacyNever: TrainingType = {
	...cpr,
	id: 'type-3',
	name: 'SHARP',
	description: null,
	expirationMonths: null,
	warningDaysYellow: 10,
	warningDaysOrange: 20,
	excludedMos: [],
	canBeExempted: false,
	exemptPersonnelIds: [],
	sortOrder: 2
};

type Request = { url: string; method: string; body: Record<string, unknown> };

function stubServer(options: { fail?: { status: number; message: string }; hold?: Promise<void> } = {}) {
	const requests: Request[] = [];
	vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
		const body = JSON.parse(init.body as string) as Record<string, unknown> & { id: string };
		requests.push({ url: _url, method: init.method as string, body });
		await options.hold;
		if (init.method === 'DELETE') return Response.json({ success: true });
		if (options.fail) return Response.json({ message: options.fail.message }, { status: options.fail.status });
		const saved = trainingTypesStore.items.find((type) => type.id === body.id);
		return Response.json({ ...saved, ...body, id: body.id ?? 'type-new' });
	});
	return requests;
}

type CatalogStub = {
	archive?: { status: number; message: string };
	usage?: Record<string, number>;
	usageHold?: Promise<void>;
	usageFailures?: number;
	deleteStatus?: number;
	deleteReplyLost?: boolean;
};

function stubCatalog(options: CatalogStub = {}) {
	const requests: Request[] = [];
	let usageFailures = options.usageFailures ?? 0;
	vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
		const method = init.method ?? 'GET';
		const body = init.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : {};
		requests.push({ url, method, body });
		if (url.endsWith('/usage')) {
			await options.usageHold;
			if (usageFailures-- > 0) return Response.json({ message: 'Usage unavailable' }, { status: 500 });
			return Response.json(options.usage ?? {});
		}
		if (url.endsWith('/archive')) {
			if (options.archive)
				return Response.json({ message: options.archive.message }, { status: options.archive.status });
			return Response.json({ archivedAt: body.archived ? '2030-03-04T05:06:07Z' : null });
		}
		if (method === 'DELETE') {
			if (options.deleteReplyLost) throw new TypeError('fetch failed');
			if (options.deleteStatus)
				return Response.json(
					{ message: 'This type has records. Archive it instead.' },
					{ status: options.deleteStatus }
				);
			return Response.json({ success: true });
		}
		throw new Error(`Unexpected request ${method} ${url}`);
	});
	return requests;
}
const field = (name: string) => screen.getByRole('textbox', { name }) as HTMLInputElement;
function mount(types: TrainingType[] = [cpr, license, legacyNever], access = accessFor(true)) {
	trainingTypesStore.load(types, 'org-1');
	return render(TrainingTypesPage, { props: { org: access, orgName: 'Test Unit', data: { personnel: [] } } });
}

describe('TrainingTypesPage', () => {
	beforeEach(() => {
		personnelRosterSnapshots.load(personnel, 'org-1');
		trainingRankCatalogStore.load([], 'org-1');
	});

	afterEach(() => {
		invalidateMock.mockReset();
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		cleanup();
		personnelRosterSnapshots.load([], 'org-test-reset');
		trainingRankCatalogStore.load([], 'org-test-reset');
		trainingTypesStore.load([], 'org-test-reset');
		personnelTrainingsStore.load([], 'org-test-reset');
	});

	describe('table', () => {
		it('gives a viewer the rules but nothing that changes a type', () => {
			mount([cpr], accessFor(false));

			expect(screen.getByText('Every 12 months')).toBeTruthy();
			expect(screen.queryByRole('button', { name: 'New type' })).toBeNull();
			expect(screen.queryByRole('button', { name: 'CPR' })).toBeNull();
			expect(screen.queryByRole('button', { name: /^Reorder/ })).toBeNull();
		});
	});

	describe('starter training types', () => {
		const calls: { method: string; body: Record<string, unknown> | null }[] = [];
		function stubSuggestions(branch: string | null, post: () => Response = () => Response.json(created)) {
			calls.length = 0;
			vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
				const method = init?.method ?? 'GET';
				calls.push({ method, body: init?.body ? JSON.parse(init.body as string) : null });
				return method === 'GET' ? Response.json({ branch }) : post();
			});
		}
		const created = { created: [], skipped: [], failed: [], trainingTypes: [] };
		const add = () => screen.getByRole('button', { name: /^Add \d+ training type/ });

		it('offers the Army list on an empty catalog and adds the checked types', async () => {
			stubSuggestions('army');
			mount([]);

			await fireEvent.click(await screen.findByRole('checkbox', { name: /^OPSEC/ }));
			await fireEvent.click(add());

			await waitFor(() => expect(calls.some(({ method }) => method === 'POST')).toBe(true));
			const post = calls.find(({ method }) => method === 'POST');
			expect(post?.body).toEqual({
				branch: 'army',
				suggestionIds: ['sharp', 'eo', 'ace', 'cyber-awareness', 'tarp', 'at-level-i', 'ctip']
			});
		});

		it('drops a starter save that settles after the user left the Organization', async () => {
			let reply: (response: Response) => void = () => {};
			stubSuggestions('army');
			const lookUpBranch = globalThis.fetch;
			vi.stubGlobal('fetch', (url: string, init?: RequestInit) =>
				init?.method === 'POST' ? new Promise<Response>((resolve) => (reply = resolve)) : lookUpBranch(url, init)
			);
			const { unmount } = mount([]);

			await screen.findByRole('checkbox', { name: /^SHARP/ });
			await fireEvent.click(add());
			unmount();
			endOrganizationLifetime();
			trainingTypesStore.load([cpr], 'org-1');
			reply(Response.json({ ...created, trainingTypes: [{ ...cpr, id: 'sharp-saved', name: 'SHARP', sortOrder: 0 }] }));
			await new Promise((resolve) => setTimeout(resolve));

			expect(trainingTypesStore.items.map(({ name }) => name)).toEqual([cpr.name]);
		});

		it('does not look up a branch for someone who cannot configure Training', async () => {
			stubSuggestions('army');
			mount([], accessFor(false));

			await new Promise((resolve) => setTimeout(resolve));
			expect(calls).toEqual([]);
			expect(screen.queryByRole('checkbox')).toBeNull();
			expect(screen.getByText('No training types yet.')).toBeTruthy();
		});
	});

	describe('creating a type', () => {
		it.each([
			['months', 'Every few months', { expirationMonths: 12, expirationDateOnly: false, warningDaysYellow: 60 }],
			['a card date', 'Date on the card', { expirationMonths: null, expirationDateOnly: true, warningDaysYellow: 60 }],
			['never', 'Never expires', { expirationMonths: null, expirationDateOnly: false, warningDaysYellow: 60 }]
		])('saves a %s type to the end of the order', async (_label, renewal, saved) => {
			const requests = stubServer();
			mount();

			await fireEvent.click(screen.getByRole('button', { name: 'New type' }));
			await fireEvent.input(field('Name'), { target: { value: '  Range safety ' } });
			await fireEvent.click(screen.getByRole('radio', { name: renewal }));
			await fireEvent.click(screen.getByRole('button', { name: 'Create type' }));

			await waitFor(() => expect(requests).toHaveLength(1));
			expect(requests[0].method).toBe('POST');
			expect(requests[0].body).toMatchObject({ name: 'Range safety', sortOrder: 3, isOptional: false, ...saved });
			await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
			await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Range safety' })));
		});

		it('puts a new type after the last saved position, not after the type count', async () => {
			const requests = stubServer();
			mount([
				{ ...cpr, sortOrder: 10 },
				{ ...license, sortOrder: 20 },
				{ ...legacyNever, sortOrder: 30 }
			]);

			await fireEvent.click(screen.getByRole('button', { name: 'New type' }));
			await fireEvent.input(field('Name'), { target: { value: 'Range safety' } });
			await fireEvent.click(screen.getByRole('button', { name: 'Create type' }));

			await waitFor(() => expect(requests).toHaveLength(1));
			expect(requests[0].body).toMatchObject({ name: 'Range safety', sortOrder: 31 });
		});
	});

	describe('editing a type', () => {
		it('saves an untouched type with the fields it already had', async () => {
			const requests = stubServer();
			mount();

			await fireEvent.click(screen.getByRole('button', { name: 'SHARP' }));
			await fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

			await waitFor(() => expect(requests).toHaveLength(1));
			expect(requests[0].method).toBe('PUT');
			expect(requests[0].body).toEqual({
				id: 'type-3',
				name: 'SHARP',
				description: null,
				color: '#22c55e',
				expirationMonths: null,
				expirationDateOnly: false,
				appliesToRoles: [],
				appliesToMos: [],
				appliesToRanks: [],
				excludedRoles: [],
				excludedMos: [],
				excludedRanks: [],
				canBeExempted: false,
				isOptional: false
			});
		});

		it('keeps the stored interval of a card-date type and its exemptions when only the name changes', async () => {
			const requests = stubServer();
			mount();

			await fireEvent.click(screen.getByRole('button', { name: 'Mil license' }));
			await fireEvent.input(field('Name'), { target: { value: 'Military license' } });
			await fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

			await waitFor(() => expect(requests).toHaveLength(1));
			expect(requests[0].body).toMatchObject({
				name: 'Military license',
				expirationMonths: 18,
				expirationDateOnly: true,
				warningDaysYellow: 75,
				warningDaysOrange: 25,
				appliesToRoles: ['Driver']
			});
			expect(requests[0].body).not.toHaveProperty('exemptPersonnelIds');
			expect(requests[0].body).not.toHaveProperty('sortOrder');
		});

		it('saves an Only some rule with an exception as the stored lists', async () => {
			const requests = stubServer();
			mount();

			await fireEvent.click(screen.getByRole('button', { name: 'Mil license' }));
			await fireEvent.click(screen.getByRole('button', { name: /Add an exception/ }));
			const except = screen.getByRole('combobox', { name: 'Except these roles, MOS and ranks' });
			await fireEvent.focus(except);
			await fireEvent.click(within(await screen.findByRole('listbox')).getByRole('option', { name: 'PFC' }));
			await fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

			await waitFor(() => expect(requests).toHaveLength(1));
			expect(requests[0].body).toMatchObject({ appliesToRoles: ['Driver'], excludedRanks: ['PFC'], isOptional: false });
		});
	});

	describe('archiving a type', () => {
		const ARCHIVED_AT = '2030-03-04T05:06:07Z';

		it('asks first, then archives the type, keeps its records and closes the sheet', async () => {
			personnelTrainingsStore.load(
				[
					{ id: 'c-1', personnelId: 'p-1', trainingTypeId: 'type-1' } as PersonnelTraining,
					{ id: 'c-2', personnelId: 'p-1', trainingTypeId: 'type-2' } as PersonnelTraining
				],
				'org-1'
			);
			const requests = stubCatalog();
			mount();

			await fireEvent.click(screen.getByRole('button', { name: 'CPR' }));
			await fireEvent.click(screen.getByRole('button', { name: 'Archive type' }));
			expect(requests).toEqual([]);
			await fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Archive' }));

			await waitFor(() => expect(screen.queryByRole('button', { name: 'CPR' })).toBeNull());
			expect(requests).toEqual([
				{ url: '/org/org-1/api/training-types/archive', method: 'PUT', body: { id: 'type-1', archived: true } }
			]);
			expect(personnelTrainingsStore.items.map((record) => record.id)).toEqual(['c-1', 'c-2']);
			await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
			expect(screen.getByRole('button', { name: /Archived/ }).textContent).toContain('1');
			await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'New type' })));
		});

		describe('the Archived list', () => {
			const archived = (type: TrainingType): TrainingType => ({ ...type, archivedAt: ARCHIVED_AT });

			it('deletes a type with no records only after asking', async () => {
				const requests = stubCatalog({ usage: { 'type-3': 0 } });
				mount([cpr, archived(legacyNever)]);

				await fireEvent.click(screen.getByRole('button', { name: /Archived/ }));
				await fireEvent.click(await screen.findByRole('button', { name: 'Delete SHARP' }));
				expect(requests.filter((request) => request.method === 'DELETE')).toEqual([]);
				await fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));

				await waitFor(() => expect(screen.queryByRole('button', { name: /Archived/ })).toBeNull());
				expect(requests.filter((request) => request.method === 'DELETE').map(({ body }) => body.id)).toEqual([
					'type-3'
				]);
				expect(trainingTypesStore.items.map((type) => type.id)).toEqual(['type-1']);
			});

			it('is not shown to someone who cannot configure Training', () => {
				mount([cpr, archived(license)], accessFor(false));

				expect(screen.queryByRole('button', { name: /Archived/ })).toBeNull();
				expect(screen.queryByText('Mil license')).toBeNull();
			});
		});
	});

	describe('reordering', () => {
		const order = () =>
			screen.getAllByRole('listitem').map((item) =>
				within(item)
					.getAllByRole('button')
					.find((button) => !button.hasAttribute('data-reorder-grip'))
					?.textContent?.trim()
			);

		it('saves a move with one complete order request', async () => {
			const requests = stubServer();
			mount();
			await fireEvent.keyDown(screen.getByRole('button', { name: 'Reorder SHARP' }), { key: 'ArrowUp' });
			await waitFor(() => expect(order()).toEqual(['CPR', 'SHARP', 'Mil license']));
			expect(requests).toEqual([
				{
					url: '/org/org-1/api/training-types/order',
					method: 'PUT',
					body: {
						trainingTypeIds: ['type-1', 'type-3', 'type-2'],
						expectedTrainingTypeIds: ['type-1', 'type-2', 'type-3']
					}
				}
			]);
			await waitFor(() =>
				expect(trainingTypesStore.items.map(({ id, sortOrder }) => [id, sortOrder])).toEqual([
					['type-1', 0],
					['type-3', 1],
					['type-2', 2]
				])
			);
		});

		it.each([false, true])('ignores a reorder reply after leaving the Organization, rejected %s', async (rejected) => {
			let release!: () => void;
			stubServer({
				hold: new Promise<void>((resolve) => {
					release = resolve;
				}),
				...(rejected ? { fail: { status: 500, message: 'Failed' } } : {})
			});
			const errorToast = vi.spyOn(toastStore, 'error').mockImplementation(() => 'toast-id');
			const page = mount();
			await fireEvent.keyDown(screen.getByRole('button', { name: 'Reorder SHARP' }), { key: 'ArrowUp' });
			trainingTypesStore.load([{ ...cpr, id: 'foreign', name: 'B catalog', sortOrder: 7 }], 'org-2');
			await page.rerender({ org: accessFor(true, 'org-2'), orgName: 'Other Unit', data: { personnel: [] } });
			await act(() => release());
			expect(screen.getByRole('button', { name: 'B catalog' })).toBeTruthy();
			expect(trainingTypesStore.items).toMatchObject([{ id: 'foreign', sortOrder: 7 }]);
			expect(errorToast).not.toHaveBeenCalled();
			expect(invalidateMock).not.toHaveBeenCalled();
		});
	});
});
