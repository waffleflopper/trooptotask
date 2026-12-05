import '@testing-library/jest-dom/vitest';
// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import type { ComponentProps } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import RatingSchemeEntryModal from './RatingSchemeEntryModal.svelte';
import { toastStore } from '$lib/stores/toast.svelte';
import type { RatingSchemeEntry } from '../rating-scheme.types';

const entry: RatingSchemeEntry = {
	id: 'entry-1',
	ratedPersonId: 'rated-1',
	evalType: 'NCOER',
	raterPersonId: 'rater-1',
	raterName: null,
	seniorRaterPersonId: 'senior-1',
	seniorRaterName: null,
	intermediateRaterPersonId: null,
	intermediateRaterName: null,
	reviewerPersonId: null,
	reviewerName: null,
	ratingPeriodStart: '2026-01-01',
	ratingPeriodEnd: '2026-12-31',
	notes: null,
	reportType: 'AN',
	workflowStatus: null,
	archivedAt: null
};

const personnel = [
	{ id: 'rated-1', rank: 'SGT', lastName: 'Rated', firstName: 'Riley' },
	{ id: 'rater-1', rank: 'SSG', lastName: 'Rater', firstName: 'Robin' },
	{ id: 'senior-1', rank: 'SFC', lastName: 'Senior', firstName: 'Sam' }
];

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

function renderWorkflow(
	value: RatingSchemeEntry,
	handlers: Pick<ComponentProps<typeof RatingSchemeEntryModal>, 'onMove' | 'onChangeRater'> & { onClose?: () => void }
) {
	return render(RatingSchemeEntryModal, {
		props: {
			entry: value,
			personnel,
			isCurrentWorkspace: () => true,
			onSave: vi.fn(),
			onMove: handlers.onMove,
			onChangeRater: handlers.onChangeRater,
			onClose: handlers.onClose ?? vi.fn()
		}
	});
}

describe('RatingSchemeEntryModal', () => {
	it.each([
		['sr-signed', {}, 'with-rated-soldier'],
		['sr-signed', { reviewerPersonId: 'senior-1' }, 'with-reviewer'],
		['rater-signed', {}, 'with-senior-rater'],
		['rater-signed', { intermediateRaterName: 'LTC Intermediate' }, 'with-intermediate-rater']
	] as const)('moves forward from %s to the next present role %j', async (from, roles, expected) => {
		const onMove = vi.fn().mockResolvedValue(expected);
		renderWorkflow({ ...entry, ...roles, workflowStatus: from }, { onMove });

		await fireEvent.click(screen.getByRole('button', { name: /^Move to/ }));

		expect(onMove).toHaveBeenCalledWith('entry-1', { from, to: expected }, expect.any(Function));
	});

	it('holds workflow moves while the draft has unsaved edits', async () => {
		const onMove = vi.fn();
		renderWorkflow({ ...entry, workflowStatus: 'drafting' }, { onMove });

		await fireEvent.input(screen.getByLabelText('Notes'), { target: { value: 'Unsaved' } });
		await fireEvent.click(screen.getByRole('button', { name: /^Move to/ }));

		expect(onMove).not.toHaveBeenCalled();
		expect((screen.getByRole('button', { name: /^Move to/ }) as HTMLButtonElement).disabled).toBe(true);
	});

	describe('rating scheme listing', () => {
		const onScheme = { ...entry, workflowStatus: 'completed' as const };

		function renderListing(
			value: RatingSchemeEntry,
			onArchive?: ComponentProps<typeof RatingSchemeEntryModal>['onArchive']
		) {
			return render(RatingSchemeEntryModal, {
				props: { entry: value, personnel, isCurrentWorkspace: () => true, onSave: vi.fn(), onArchive, onClose: vi.fn() }
			});
		}

		it.each([
			['an open evaluation', { ...entry, workflowStatus: 'drafting' as const }],
			['a completed evaluation', onScheme]
		])('archives %s and then offers to restore it', async (_label, value) => {
			const onArchive = vi.fn().mockResolvedValue('2026-06-01T00:00:00.000Z');
			renderListing(value, onArchive);

			await fireEvent.click(screen.getByRole('button', { name: 'Archive' }));

			expect(onArchive).toHaveBeenCalledWith('entry-1', true, expect.any(Function));
			expect(await screen.findByRole('button', { name: 'Restore to rating scheme' })).toBeTruthy();
			expect(screen.queryByRole('button', { name: 'Archive' })).toBeNull();
		});
	});

	describe('change of rater', () => {
		beforeEach(() => {
			vi.useFakeTimers({ toFake: ['Date'] });
			vi.setSystemTime(new Date('2027-03-01T12:00:00'));
		});
		afterEach(() => vi.useRealTimers());

		async function openChangeRater() {
			await fireEvent.click(screen.getByRole('button', { name: 'Change rater' }));
			return screen.findByRole('alertdialog', { name: 'Change rater' });
		}

		async function chooseExternalRater(name: string, confirm?: HTMLElement) {
			confirm ??= await openChangeRater();
			await fireEvent.click(within(confirm).getByRole('button', { name: 'New rater' }));
			const search = screen
				.getAllByPlaceholderText('Search unit or type a name...')
				.find((input) => input.closest('[data-state="open"]'));
			await fireEvent.input(search!, { target: { value: name } });
			await fireEvent.click(await screen.findByRole('option', { name: `Use "${name}" as an external rater` }));
			return confirm;
		}

		it('sends one new rater with the last day clamped to the rating period, then closes', async () => {
			const onChangeRater = vi.fn().mockResolvedValue(true);
			const onClose = vi.fn();
			vi.spyOn(toastStore, 'success').mockImplementation(() => 'toast-id');
			renderWorkflow({ ...entry, workflowStatus: 'with-rater' }, { onChangeRater, onClose });

			const confirm = await chooseExternalRater('SSG Incoming');
			await fireEvent.click(within(confirm).getByRole('button', { name: 'Change rater' }));

			await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
			expect(onChangeRater).toHaveBeenCalledWith(
				'entry-1',
				{ changeDate: '2026-12-31', raterPersonId: null, raterName: 'SSG Incoming' },
				expect.any(Function)
			);
		});
	});
});
