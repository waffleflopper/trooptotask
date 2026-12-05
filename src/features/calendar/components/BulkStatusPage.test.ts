// @vitest-environment happy-dom
import { createClientAccess, type ClientAccessFacts } from '$lib/access/clientAccess';
import { createCapabilityMap } from '$lib/access/memberAccessShape';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';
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
});
