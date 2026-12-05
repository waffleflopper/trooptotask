// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PersonnelModal from './PersonnelModal.svelte';
import type { RankCatalogEntry } from '$features/personnel/contracts';

afterEach(async () => {
	cleanup();
	// bits-ui schedules dialog body-scroll cleanup with a 24ms delay.
	await new Promise((resolve) => setTimeout(resolve, 30));
	vi.restoreAllMocks();
});

describe('PersonnelModal', () => {
	const armyRankCatalog: RankCatalogEntry[] = [
		{
			code: 'ADM',
			label: 'Admiral',
			service: 'navy',
			category: 'officer',
			payGrade: 'O-10',
			state: 'active',
			sortOrder: 0
		},
		{
			code: 'SPC',
			label: 'Specialist',
			service: 'army',
			category: 'enlisted',
			payGrade: 'E-4',
			state: 'active',
			sortOrder: 1
		}
	];

	it('defaults new Personnel to SPC when the common rank is available', async () => {
		const onClose = vi.fn();
		const onSubmit = vi.fn().mockResolvedValue(undefined);

		render(PersonnelModal, {
			props: {
				groups: [],
				rankCatalog: armyRankCatalog,
				onSubmit,
				onClose
			}
		});

		await fireEvent.input(screen.getByLabelText(/Last Name/i), { target: { value: 'Nolan' } });
		await fireEvent.input(screen.getByLabelText(/First Name/i), { target: { value: 'Avery' } });
		await fireEvent.click(screen.getByTestId('personnel-save'));

		await waitFor(() => {
			expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ rank: 'SPC' }));
		});
	});

	it('never resends an add whose outcome the server did not confirm', async () => {
		const onSubmit = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
		render(PersonnelModal, { props: { groups: [], rankCatalog: armyRankCatalog, onSubmit, onClose: vi.fn() } });
		await fireEvent.input(screen.getByLabelText(/Last Name/i), { target: { value: 'Smith' } });
		await fireEvent.input(screen.getByLabelText(/First Name/i), { target: { value: 'Jane' } });
		await fireEvent.click(screen.getByTestId('personnel-save'));

		await waitFor(() => expect(screen.getByRole('button', { name: 'Reload roster' })).toBeTruthy());
		expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
		await fireEvent.submit(document.getElementById('personnel-form')!);
		await fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Enter', ctrlKey: true });
		await fireEvent.click(screen.getByRole('button', { name: /add another/i }));

		expect(onSubmit).toHaveBeenCalledTimes(1);
	});

	it('submits blank ETS and PCS / DEROS fields as null', async () => {
		const onClose = vi.fn();
		const onSubmit = vi.fn().mockResolvedValue(undefined);

		render(PersonnelModal, {
			props: {
				groups: [],
				rankCatalog: armyRankCatalog,
				onSubmit,
				onClose
			}
		});

		await fireEvent.input(screen.getByLabelText(/Last Name/i), { target: { value: 'Smith' } });
		await fireEvent.input(screen.getByLabelText(/First Name/i), { target: { value: 'Jane' } });
		await fireEvent.click(screen.getByTestId('personnel-save'));

		await waitFor(() => {
			expect(onSubmit).toHaveBeenCalledWith(
				expect.objectContaining({
					ets: null,
					deros: null
				})
			);
			expect(onClose).toHaveBeenCalledTimes(1);
		});
	});

	it('assigns a team inside a squad from the Group tree and shows its path', async () => {
		const onSubmit = vi.fn().mockResolvedValue(undefined);
		render(PersonnelModal, {
			props: {
				groups: [
					{ id: 'plt', name: '2nd Platoon', sortOrder: 0, parentId: null, depth: 1 },
					{ id: 'sq', name: '1st Squad', sortOrder: 0, parentId: 'plt', depth: 2 },
					{ id: 'alpha', name: 'Alpha Team', sortOrder: 0, parentId: 'sq', depth: 3 },
					{ id: 'bravo', name: 'Bravo Team', sortOrder: 1, parentId: 'sq', depth: 3 },
					{ id: 'hq', name: 'HQ', sortOrder: 1, parentId: null, depth: 1 }
				],
				allowUnassigned: true,
				rankCatalog: armyRankCatalog,
				onSubmit,
				onClose: vi.fn()
			}
		});
		await fireEvent.input(screen.getByLabelText(/Last Name/i), { target: { value: 'Moss' } });
		await fireEvent.input(screen.getByLabelText(/First Name/i), { target: { value: 'Avery' } });

		await fireEvent.click(screen.getByRole('button', { name: 'Group' }));
		await fireEvent.input(await screen.findByRole('combobox', { name: 'Search Groups' }), {
			target: { value: 'bravo' }
		});
		await fireEvent.click(screen.getByRole('treeitem', { name: 'Bravo Team' }));

		expect(screen.getByRole('button', { name: 'Group' }).textContent).toContain('2nd Platoon › 1st Squad › Bravo Team');
		await fireEvent.click(screen.getByTestId('personnel-save'));
		await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ groupId: 'bravo' })));
	});

	describe('Add and add another', () => {
		const groups = [{ id: 'g-supply', name: 'Supply section', sortOrder: 0, parentId: null, depth: 1 as const }];

		async function typePerson(lastName: string, firstName: string) {
			await fireEvent.input(screen.getByLabelText(/Last Name/i), { target: { value: lastName } });
			await fireEvent.input(screen.getByLabelText(/First Name/i), { target: { value: firstName } });
		}

		it('keeps Rank, MOS and Group, clears the rest, counts the adds and refocuses Last name', async () => {
			const onClose = vi.fn();
			const onSubmit = vi.fn().mockResolvedValue(undefined);
			render(PersonnelModal, { props: { groups, rankCatalog: armyRankCatalog, onSubmit, onClose } });
			await typePerson('Alvarez', 'Maria');
			await fireEvent.input(screen.getByLabelText(/MOS/i), { target: { value: '92Y' } });
			await fireEvent.input(screen.getByLabelText(/Duty Role/i), { target: { value: 'Supply clerk' } });
			await fireEvent.click(screen.getByRole('button', { name: 'Group' }));
			await fireEvent.click(await screen.findByRole('treeitem', { name: 'Supply section' }));

			await fireEvent.click(screen.getByRole('button', { name: /Add and add another/ }));

			await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText(/Last Name/i)));
			expect(onSubmit).toHaveBeenCalledWith(
				expect.objectContaining({ rank: 'SPC', lastName: 'Alvarez', mos: '92Y', groupId: 'g-supply' })
			);
			expect((screen.getByLabelText(/Last Name/i) as HTMLInputElement).value).toBe('');
			expect((screen.getByLabelText(/First Name/i) as HTMLInputElement).value).toBe('');
			expect((screen.getByLabelText(/Duty Role/i) as HTMLInputElement).value).toBe('');
			expect((screen.getByLabelText(/MOS/i) as HTMLInputElement).value).toBe('92Y');
			expect(screen.getByRole('status').textContent).toMatch(/SPC Alvarez\D+1\b/);
			expect(onClose).not.toHaveBeenCalled();

			await typePerson('Okafor', 'Ben');
			await fireEvent.keyDown(screen.getByLabelText(/First Name/i), { key: 'Enter', ctrlKey: true });

			await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/SPC Okafor\D+2\b/));
			expect(onSubmit).toHaveBeenLastCalledWith(
				expect.objectContaining({ rank: 'SPC', lastName: 'Okafor', mos: '92Y', groupId: 'g-supply' })
			);

			await fireEvent.click(screen.getByRole('button', { name: 'Done' }));
			expect(onClose).toHaveBeenCalledTimes(1);
		});
	});

	describe('dismissal with a typed draft', () => {
		function renderOpenModal(onClose = vi.fn()) {
			render(PersonnelModal, {
				props: { groups: [], rankCatalog: armyRankCatalog, onSubmit: vi.fn(), onClose }
			});
			return { onClose, dialog: screen.getByRole('dialog') };
		}

		it('keeps the dialog and the typed values when Escape is pressed with a draft', async () => {
			const { onClose, dialog } = renderOpenModal();
			await fireEvent.input(screen.getByLabelText(/Last Name/i), { target: { value: 'Nolan' } });

			await fireEvent.keyDown(dialog, { key: 'Escape' });

			expect(screen.getByRole('dialog')).toBe(dialog);
			expect((screen.getByLabelText(/Last Name/i) as HTMLInputElement).value).toBe('Nolan');
			expect(onClose).not.toHaveBeenCalled();
		});
	});
});
