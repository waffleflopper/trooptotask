// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RatingSchemePageContext, ratingSchemeWorkspaceLane, loadRatingSchemeModals } from '$features/rating-scheme';
import type { RatingSchemeEntry } from '$features/rating-scheme/contracts';
import type { PersonnelLookup } from '$features/personnel/contracts';
import { ModalRegistry } from '$lib/utils/modalRegistry.svelte';
import { toastStore } from '$lib/stores/toast.svelte';
import { submitDeletionRequest } from '$features/deletion-requests';
import { ratingSchemeStore } from '$features/rating-scheme/ratingSchemeStore.test-support.svelte';
import { settles } from '$lib/test-support/settles';
const { default: RatingSchemeModals } = await loadRatingSchemeModals();

const entry: RatingSchemeEntry = {
	id: 'evaluation-a',
	ratedPersonId: 'person-a',
	evalType: 'NCOER',
	raterPersonId: null,
	raterName: 'External Rater',
	seniorRaterPersonId: null,
	seniorRaterName: 'External Senior Rater',
	intermediateRaterPersonId: null,
	intermediateRaterName: null,
	reviewerPersonId: null,
	reviewerName: null,
	ratingPeriodStart: '2026-01-01',
	ratingPeriodEnd: '2026-12-31',
	notes: 'Saved notes',
	reportType: 'AN',
	workflowStatus: null,
	archivedAt: null
};
const otherEntry = { ...entry, id: 'evaluation-b', ratedPersonId: 'person-b', notes: 'Other evaluation' };
const foreignEntry = { ...otherEntry, id: 'foreign-evaluation', notes: 'B saved notes' };

const foreignEditorOptions = {
	orgId: 'org-b',
	items: [foreignEntry],
	editingEntry: foreignEntry,
	personnelLookup: [{ id: 'person-b', rank: 'SPC', firstName: 'Synthetic', lastName: 'Foreign' }]
};

function applySnapshot(orgId: string, items: RatingSchemeEntry[]) {
	const read = ratingSchemeWorkspaceLane.ratingSchemeEntries.beginSnapshot();
	read.apply(items, orgId);
	read.close();
}

async function openEditor({
	orgId = 'org-a',
	items = [entry, otherEntry],
	editingEntry = entry,
	personnelLookup = [{ id: 'person-a', rank: 'SGT', firstName: 'Synthetic', lastName: 'Able' }]
}: {
	orgId?: string;
	items?: RatingSchemeEntry[];
	editingEntry?: RatingSchemeEntry | null;
	personnelLookup?: PersonnelLookup[];
} = {}) {
	applySnapshot(orgId, items);
	const modals = new ModalRegistry();
	modals.open('rating-modal', { entry: editingEntry });
	new RatingSchemePageContext(
		{ orgId, orgName: 'Synthetic workspace', ratingSchemeEntries: items, personnelLookup: [] },
		modals,
		{} as ConstructorParameters<typeof RatingSchemePageContext>[2]
	);
	const editor = render(RatingSchemeModals, {
		orgId,
		modals,
		personnelLookup,
		onRequestDeletion: (id, description, isCurrent) =>
			submitDeletionRequest(orgId, 'rating_scheme_entry', id, description, `/org/${orgId}/evals`, isCurrent)
	});
	return { modals, ...editor };
}

async function confirmDeletion() {
	await fireEvent.click(screen.getByRole('button', { name: 'Delete entry' }));
	await fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: /Delete Entry/ }));
}

async function chooseExternal(role: string, name: string) {
	await fireEvent.click(screen.getByRole('button', { name: role }));
	const search = screen
		.getAllByPlaceholderText('Search unit or type a name...')
		.find((input) => input.closest('[data-state="open"]'));
	await fireEvent.input(search!, { target: { value: name } });
	await fireEvent.click(await screen.findByRole('option', { name: `Use "${name}" as an external rater` }));
}

async function prepareNewEntry() {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date('2026-01-01T12:00:00Z'));
	await fireEvent.click(screen.getByRole('button', { name: 'Rated Soldier' }));
	const search = screen.getByPlaceholderText('Search personnel...');
	await fireEvent.input(search, { target: { value: 'Able' } });
	await fireEvent.keyDown(search, { key: 'Enter' });
	await fireEvent.click(screen.getByRole('button', { name: 'Report' }));
	await fireEvent.keyDown(screen.getByRole('button', { name: 'Report' }), { key: 'ArrowDown' });
	await fireEvent.keyDown(screen.getByRole('button', { name: 'Report' }), { key: 'Enter' });
	await chooseExternal('Rater', 'MAJ Current Rater');
	await chooseExternal('Senior rater', 'COL Current Senior');
	await fireEvent.click(screen.getByRole('button', { name: 'Start' }));
	await fireEvent.click(screen.getByRole('button', { name: 'Thursday, January 1, 2026' }));
}

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	ratingSchemeWorkspaceLane.ratingSchemeEntries.unload();
});

describe('Evals deletion recovery', () => {
	it('retains a failed create draft and supports explicit retry through the current form', async () => {
		const successToast = vi.spyOn(toastStore, 'success').mockReturnValue('success');
		const errorToast = vi.spyOn(toastStore, 'error').mockReturnValue('error');
		const requests: unknown[] = [];
		vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
			const data = JSON.parse(init.body as string);
			requests.push(data);
			if (requests.length === 1) return Response.json({ message: 'Create temporarily unavailable' }, { status: 503 });
			return Response.json({ id: 'created-evaluation', ...data });
		});
		const { modals } = await openEditor({ editingEntry: null });
		await prepareNewEntry();
		await fireEvent.input(screen.getByLabelText('Notes'), { target: { value: 'New current draft' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Add entry' }));
		await waitFor(() =>
			expect(within(screen.getByRole('dialog')).getByRole('alert').textContent?.replace(/\s+/g, ' ').trim()).toBe(
				'Rating entry was not saved Create temporarily unavailable'
			)
		);
		await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add entry' })));
		expect(modals.isOpen('rating-modal')).toBe(true);
		expect((screen.getByLabelText('Notes') as HTMLTextAreaElement).value).toBe('New current draft');
		await waitFor(() =>
			expect((screen.getByRole('button', { name: 'Add entry' }) as HTMLButtonElement).disabled).toBe(false)
		);
		await fireEvent.click(screen.getByRole('button', { name: 'Add entry' }));
		await waitFor(() => expect(modals.isOpen('rating-modal')).toBe(false));
		expect(successToast).toHaveBeenCalledWith('Rating entry added');
		expect(requests).toHaveLength(2);
		expect(requests[0]).toEqual(requests[1]);
		expect(errorToast).not.toHaveBeenCalled();
		expect(requests[1]).toEqual(
			expect.objectContaining({
				ratedPersonId: 'person-a',
				notes: 'New current draft',
				reportType: 'AN',
				ratingPeriodStart: '2026-01-01',
				ratingPeriodEnd: '2026-12-31'
			})
		);
	});

	it('retires held update feedback after leaving the originating workspace', async () => {
		let release!: (response: Response) => void;
		const pending = new Promise<Response>((resolve) => {
			release = resolve;
		});
		const errorToast = vi.spyOn(toastStore, 'error').mockReturnValue('error');
		const successToast = vi.spyOn(toastStore, 'success').mockReturnValue('success');
		const update = vi.spyOn(ratingSchemeStore, 'updateOrThrow');
		vi.stubGlobal('fetch', () => pending);
		const origin = await openEditor();
		await fireEvent.input(screen.getByLabelText('Notes'), { target: { value: 'Held A edit' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
		expect((screen.getByRole('button', { name: 'Saving...' }) as HTMLButtonElement).disabled).toBe(true);
		origin.unmount();
		const { modals: foreignModals } = await openEditor(foreignEditorOptions);
		await fireEvent.input(screen.getByLabelText('Notes'), { target: { value: 'B retained draft' } });
		await act(async () => {
			release(Response.json({ ...entry, notes: 'Held A edit' }));
			expect(await settles(update.mock.results[0].value)).toBe(false);
		});
		expect(errorToast).not.toHaveBeenCalled();
		expect(successToast).not.toHaveBeenCalled();
		expect(ratingSchemeStore.items).toEqual([foreignEntry]);
		expect(foreignModals.isOpen('rating-modal')).toBe(true);
		expect((screen.getByLabelText('Notes') as HTMLTextAreaElement).value).toBe('B retained draft');
	});

	it('keeps the initiating deletion description through a same-Organization personnel refresh', async () => {
		const held = Promise.withResolvers<Response>();
		const infoToast = vi.spyOn(toastStore, 'info').mockReturnValue('info');
		const errorToast = vi.spyOn(toastStore, 'error').mockReturnValue('error');
		const requests: { url: string; method: string; body: unknown }[] = [];
		vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
			requests.push({ url, method: init.method!, body: JSON.parse(init.body as string) });
			return init.method === 'DELETE' ? held.promise : Promise.resolve(Response.json({}, { status: 201 }));
		});
		const origin = await openEditor();
		await confirmDeletion();
		await origin.rerender({
			personnelLookup: [{ id: 'person-a', rank: 'SSG', firstName: 'Refreshed', lastName: 'Changed' }]
		});
		held.resolve(Response.json({ requiresApproval: true }, { status: 202 }));
		await waitFor(() => expect(origin.modals.isOpen('rating-modal')).toBe(false));
		expect(requests).toHaveLength(2);
		expect(requests[1]).toEqual({
			url: '/org/org-a/api/deletion-requests',
			method: 'POST',
			body: {
				resourceType: 'rating_scheme_entry',
				resourceId: entry.id,
				resourceDescription: 'Rating scheme entry for SGT Able',
				resourceUrl: '/org/org-a/evals'
			}
		});
		expect(infoToast).toHaveBeenCalledTimes(1);
		expect(errorToast).not.toHaveBeenCalled();
		expect(ratingSchemeStore.items).toEqual([entry, otherEntry]);
	});
});
