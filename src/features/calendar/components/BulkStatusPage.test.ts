// @vitest-environment happy-dom
import { createClientAccess, type ClientAccessFacts } from '$lib/access/clientAccess';
import { createCapabilityMap } from '$lib/access/memberAccessShape';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import BulkStatusPage from './BulkStatusPage.svelte';

const { gotoMock, pageMock } = vi.hoisted(() => ({
	gotoMock: vi.fn(),
	pageMock: {
		url: new URL('http://localhost/org/org-1/calendar/bulk?tab=add'),
		shallow: null as { url: URL } | null,
		state: {} as App.PageState
	}
}));

let accessFacts: ClientAccessFacts = { membershipRole: 'owner' };
let orgUrlSegment = 'org-1';
const access = createClientAccess(() => accessFacts);
const org = {
	get orgUrlSegment() {
		return orgUrlSegment;
	},
	get scopeSet() {
		return access.scopeSet;
	},
	affordanceForFeatureAction: access.affordanceForFeatureAction
};

vi.mock('$app/navigation', () => ({
	goto: gotoMock,
	invalidate: vi.fn(),
	invalidateAll: vi.fn(),
	afterNavigate: vi.fn()
}));

vi.mock('$app/state', () => ({
	page: pageMock
}));

vi.mock('./BulkStatusAdd.svelte', async () => ({
	default: (await import('../test-support/BulkStatusAddFinishStub.svelte')).default
}));

vi.mock('./BulkStatusRemove.svelte', async () => ({
	default: (await import('../test-support/BulkStatusRemoveFinishStub.svelte')).default
}));

vi.mock('$features/calendar/stores/statusTypes.svelte', () => ({
	statusTypesStore: { items: [] }
}));

vi.mock('$features/calendar/stores/availability.svelte', () => ({
	availabilityStore: { items: [], addBatch: vi.fn(), removeBatch: vi.fn() }
}));

vi.mock('$features/personnel', async (importOriginal) => ({
	...(await importOriginal<typeof import('$features/personnel')>()),
	pinnedGroupsStore: { list: [] }
}));

function renderPage(orgId = 'org-1') {
	return render(BulkStatusPage, {
		props: { org, data: { orgId, orgName: 'Test Unit', personnel: [], allPersonnel: [] } }
	});
}

describe('BulkStatusPage', () => {
	beforeEach(() => {
		cleanup();
		gotoMock.mockReset();
		pageMock.url = new URL('http://localhost/org/org-1/calendar/bulk?tab=add');
		pageMock.shallow = null;
		pageMock.state = {};
		orgUrlSegment = 'org-1';
		accessFacts = { membershipRole: 'member', capabilityMap: createCapabilityMap('configure') };
	});

	it('preserves the permission gate when availability operation is denied', () => {
		accessFacts = { membershipRole: 'member', capabilityMap: createCapabilityMap('view') };

		renderPage();

		expect(screen.getByText('Access restricted.')).toBeTruthy();
		expect(screen.queryByRole('group', { name: 'Bulk status sections' })).toBeNull();
		expect(screen.getByRole('link', { name: 'Back to calendar' })).toBeTruthy();
	});

	it('allows Calendar operators to use bulk status', () => {
		accessFacts = { membershipRole: 'member', capabilityMap: { ...createCapabilityMap('none'), calendar: 'operate' } };

		renderPage();

		expect(screen.getByRole('group', { name: 'Bulk status sections' })).toBeTruthy();
		expect(screen.queryByText('Access restricted.')).toBeNull();
	});

	it('returns to the Tasking that asked for the prefill, and to the Calendar otherwise', () => {
		const tasking = '00000000-0000-4000-8000-000000000101';
		pageMock.url = new URL(
			`http://localhost/org/org-1/calendar/bulk?tab=add&tasking=${tasking}&people=00000000-0000-4000-8000-000000000501&from=2030-10-19&to=2030-10-23`
		);
		const { unmount } = renderPage();

		expect(screen.getByRole('link', { name: 'Back to tasking' }).getAttribute('href')).toBe(
			`/org/org-1/calendar/taskings/${tasking}`
		);

		unmount();
		pageMock.url = new URL(
			'http://localhost/org/org-1/calendar/bulk?tab=add&tasking=../../admin&from=2030-10-19&to=2030-10-23'
		);
		renderPage();

		expect(screen.getByRole('link', { name: 'Back to calendar' }).getAttribute('href')).toBe('/org/org-1/calendar');
	});

	it('switches tabs in place on the address bar, keeping an open drawer and its history', async () => {
		pageMock.shallow = { url: new URL('http://localhost/org/org-1/calendar/bulk?tab=add&help=bulk-statuses') };
		pageMock.state = { help: { guide: 'bulk-statuses', depth: 2 } };
		renderPage();

		await fireEvent.click(screen.getByRole('radio', { name: 'Remove' }));

		expect(gotoMock).toHaveBeenCalledWith('/org/org-1/calendar/bulk?tab=remove&help=bulk-statuses', {
			shallow: true,
			replace: true,
			state: { help: { guide: 'bulk-statuses', depth: 2 } }
		});
	});

	it('marks the section named by the URL tab as checked', () => {
		pageMock.url = new URL('http://localhost/org/org-1/calendar/bulk?tab=remove');

		renderPage();

		const sections = screen.getByRole('group', { name: 'Bulk status sections' });
		expect(within(sections).getByRole('radio', { name: 'Remove' }).getAttribute('aria-checked')).toBe('true');
		expect(within(sections).getByRole('radio', { name: 'Add' }).getAttribute('aria-checked')).toBe('false');
	});
});
