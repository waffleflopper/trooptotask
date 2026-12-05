// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Personnel } from '../personnel.types';
import type { PersonnelExtendedInfo } from '../personnelExtendedInfo.types';

const { gotoMock, beforeNavigateMock } = vi.hoisted(() => ({ gotoMock: vi.fn(), beforeNavigateMock: vi.fn() }));
vi.mock('$app/navigation', () => ({ goto: gotoMock, invalidate: vi.fn(), beforeNavigate: beforeNavigateMock }));
vi.mock('$lib/components/ui/date-picker', async () => ({
	DatePicker: (await import('$features/calendar/test-support/DatePickerInputStub.svelte')).default
}));

import type { OrganizationRankCatalogEntry } from '../rankCatalogContracts';
import DataSheetEditorHarness from '../test-support/DataSheetEditorHarness.svelte';

const person: Personnel = {
	id: 'person-1',
	slug: 'rivera-monica',
	rank: 'SGT',
	lastName: 'Rivera',
	firstName: 'Monica',
	mos: '68W',
	clinicRole: 'Medic',
	ets: '2027-03-14',
	deros: null,
	groupId: 'group-1',
	groupName: 'Alpha',
	archivedAt: null
};

const info: PersonnelExtendedInfo = {
	dodId: '0123456789',
	bloodType: 'O+',
	basd: '',
	dateOfRank: '',
	maritalStatus: '',
	maritalStatusDate: '',
	numberOfDependents: null,
	children: [],
	civilianEducation: '',
	militaryEducation: [],
	emergencyContactName: '',
	emergencyContactRelationship: '',
	emergencyContactPhone: '',
	spouseName: '',
	spousePhone: '',
	vehicleMakeModel: '',
	vehiclePlate: '',
	vehicleColor: '',
	personalEmail: '',
	personalPhone: '',
	addressStreet: '',
	addressCity: '',
	addressState: '',
	addressZip: '',
	address: '',
	updatedAt: null,
	updatedBy: null
};

beforeEach(() => {
	gotoMock.mockReset();
	beforeNavigateMock.mockReset();
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

const catalogs = {
	groups: [{ id: 'group-1', name: 'Alpha', sortOrder: 0, parentId: null, depth: 1 as const }],
	rankCatalog: [
		{
			organizationId: 'org-1',
			source: 'built-in',
			code: 'SGT',
			label: 'Sergeant',
			service: 'army',
			category: 'enlisted',
			payGrade: 'E-5',
			state: 'active',
			sortOrder: 0
		}
	] satisfies OrganizationRankCatalogEntry[],
	lossWarningWindowDays: 180
};

function renderEditor() {
	render(DataSheetEditorHarness, {
		props: { orgId: 'org-1', orgUrlSegment: 'org-alpha', person, info, ...catalogs, today: '2026-10-18' }
	});
}

describe('PersonnelDataSheetEditor', () => {
	it('navigates to the saved record after a successful save', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue(
				Response.json({
					saved: true,
					person: { ...person, lastName: 'Rivera-Cole', slug: 'rivera-cole-monica' },
					extendedInfo: info
				})
			)
		);
		renderEditor();
		await fireEvent.input(screen.getByLabelText('Last name'), { target: { value: 'Rivera-Cole' } });

		await fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

		await waitFor(() =>
			expect(gotoMock).toHaveBeenCalledWith('/org/org-alpha/personnel/rivera-cole-monica/data-sheet', {
				replace: true,
				invalidate: ['app:personnel-detail-header', 'app:personnel-detail-data-sheet']
			})
		);
	});

	it('cancels a navigation away from a changed form and offers to discard', async () => {
		renderEditor();
		await fireEvent.input(screen.getByLabelText('Personal phone'), { target: { value: '(910) 555-0148' } });
		const guard = beforeNavigateMock.mock.calls[0][0] as (navigation: unknown) => void;
		const cancel = vi.fn();

		guard({
			cancel,
			willUnload: false,
			to: { url: new URL('http://localhost/org/org-alpha/personnel') },
			type: 'link'
		});

		expect(cancel).toHaveBeenCalledTimes(1);
		const dialog = await screen.findByRole('alertdialog');
		expect(within(dialog).getByRole('button', { name: 'Discard changes' })).toBeTruthy();
	});
});
