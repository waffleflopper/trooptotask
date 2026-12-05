// @vitest-environment happy-dom
import type { ComponentProps } from 'svelte';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import TrainingViewsSheet from './TrainingViewsSheet.svelte';
import { trainingTypesStore } from '$features/training/stores/trainingTypes.svelte';
import { trainingViewsStore } from '$features/training/stores/trainingViews.svelte';
import type { TrainingType, TrainingView } from '$features/training/training.types';

function makeType(id: string, name: string, sortOrder: number, overrides: Partial<TrainingType> = {}): TrainingType {
	return {
		archivedAt: null,
		id,
		name,
		description: null,
		expirationMonths: 12,
		warningDaysYellow: 60,
		warningDaysOrange: 30,
		appliesToRoles: [],
		appliesToMos: [],
		appliesToRanks: [],
		excludedRoles: [],
		excludedMos: [],
		excludedRanks: [],
		color: '#22c55e',
		sortOrder,
		expirationDateOnly: false,
		canBeExempted: false,
		exemptPersonnelIds: [],
		isOptional: false,
		...overrides
	};
}

const trainingTypes = [
	makeType('t-sharp', 'SHARP', 0),
	makeType('t-eo', 'EO', 1),
	makeType('t-cyber', 'Cyber Awareness', 2),
	makeType('t-cls', 'CLS', 3, { expirationMonths: 36 }),
	makeType('t-license', 'Mil license', 4, { expirationDateOnly: true, expirationMonths: null })
];

function makeView(id: string, name: string, columnIds: string[]): TrainingView {
	return {
		id,
		name,
		columnIds,
		createdBy: 'user-1',
		createdAt: '2026-05-10T00:00:00.000Z',
		updatedAt: '2026-05-10T00:00:00.000Z'
	};
}

const annual = makeView('view-annual', 'Annual trainings', ['t-eo', 't-sharp']);
const medical = makeView('view-medical', 'Aid station', ['t-cls']);

type SheetProps = ComponentProps<typeof TrainingViewsSheet>;
type Props = Partial<{
	canMutate: boolean;
	saveView: Mock<SheetProps['saveView']>;
	deleteView: Mock<SheetProps['deleteView']>;
	returnFocusTo: SheetProps['returnFocusTo'];
	onClose: Mock<SheetProps['onClose']>;
	workspaceReady: boolean;
}>;

function renderSheet(props: Props = {}) {
	const saveView =
		props.saveView ??
		vi.fn<SheetProps['saveView']>(async (draft) => makeView(draft.id ?? 'view-new', draft.name, draft.columnIds));
	const deleteView = props.deleteView ?? vi.fn<SheetProps['deleteView']>(async () => 'deleted');
	const onClose = props.onClose ?? vi.fn<SheetProps['onClose']>();
	render(TrainingViewsSheet, {
		props: {
			orgId: 'org-1',
			workspaceReady: props.workspaceReady ?? true,
			canMutate: props.canMutate ?? true,
			saveView,
			deleteView,
			returnFocusTo: props.returnFocusTo,
			onClose
		}
	});
	return { saveView, deleteView, onClose };
}

async function openEditor(name: string) {
	await fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${name}`) }));
	await screen.findByRole('textbox', { name: 'View name' });
}

describe('TrainingViewsSheet', () => {
	beforeEach(() => {
		trainingTypesStore.load(trainingTypes, 'org-1');
		trainingViewsStore.load([annual, medical], 'org-1');
	});

	afterEach(() => {
		cleanup();
		vi.unstubAllGlobals();
		trainingTypesStore.load([], 'org-test-reset');
		trainingViewsStore.load([], 'org-test-reset');
	});

	it('saves the name and the ordered column ids, then returns to the list', async () => {
		const { saveView } = renderSheet();
		await openEditor('Annual trainings');

		await fireEvent.click(screen.getByRole('checkbox', { name: 'CLS' }));
		await fireEvent.click(screen.getByRole('checkbox', { name: 'EO' }));
		await fireEvent.input(screen.getByRole('textbox', { name: 'View name' }), { target: { value: 'Yearly' } });
		await fireEvent.click(screen.getByRole('button', { name: 'Save view' }));

		await waitFor(() => expect(screen.queryByRole('textbox', { name: 'View name' })).toBeNull());
		expect(saveView).toHaveBeenCalledWith({ id: 'view-annual', name: 'Yearly', columnIds: ['t-sharp', 't-cls'] });
		await waitFor(() => expect(document.activeElement).toBe(document.querySelector('[data-view-id="view-annual"]')));
	});

	it('deletes a view after the confirm and returns to the list', async () => {
		const { deleteView } = renderSheet();
		await openEditor('Aid station');

		await fireEvent.click(screen.getByRole('button', { name: 'Delete view' }));
		const confirm = screen.getByRole('alertdialog');
		expect(confirm.textContent).toContain('Aid station');
		await fireEvent.click(within(confirm).getByRole('button', { name: 'Delete' }));

		await waitFor(() => expect(deleteView).toHaveBeenCalledWith('view-medical'));
		await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
		expect(screen.queryByRole('textbox', { name: 'View name' })).toBeNull();
	});

	it('offers no editing to someone who cannot manage views', () => {
		renderSheet({ canMutate: false });

		expect(screen.queryByRole('button', { name: 'New view' })).toBeNull();
		expect(
			(screen.getByRole('button', { name: 'Annual trainings 2 of 5 columns' }) as HTMLButtonElement).disabled
		).toBe(true);
	});
});
