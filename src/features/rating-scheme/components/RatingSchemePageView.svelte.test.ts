// @vitest-environment happy-dom
import { createClientAccess } from '$lib/access/clientAccess';
import { createCapabilityMap } from '$lib/access/memberAccessShape';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import RatingSchemePageView from './RatingSchemePageView.svelte';
import { RatingSchemePageContext, type RatingSchemePageData } from '../contexts/RatingSchemePageContext.svelte';
import { ratingSchemeStore } from '../stores/ratingScheme.svelte';
import type { RatingSchemeEntry } from '../rating-scheme.types';
import { ModalRegistry } from '$lib/utils/modalRegistry.svelte';
import { stubToolbarWidths } from '$lib/test-support/toolbarWidths';

const LOADED = 'http://localhost/org/org-1/evals';
const pageState = $state<{ url: URL; shallow: { url: URL } | null; state: object }>({
	url: new URL(LOADED),
	shallow: null,
	state: {}
});

vi.mock('$app/state', () => ({
	page: {
		get url() {
			return pageState.url;
		},
		get shallow() {
			return pageState.shallow;
		},
		get state() {
			return pageState.state;
		}
	}
}));
vi.mock('$app/navigation', () => ({
	goto: async (href: string, options: { state: object }) => {
		pageState.shallow = { url: new URL(href, pageState.url) };
		pageState.state = options.state;
	}
}));

const entries: RatingSchemeEntry[] = [
	{
		id: 'overdue',
		ratedPersonId: 'p1',
		evalType: 'NCOER',
		raterPersonId: null,
		raterName: null,
		seniorRaterPersonId: null,
		seniorRaterName: null,
		intermediateRaterPersonId: null,
		intermediateRaterName: null,
		reviewerPersonId: null,
		reviewerName: null,
		ratingPeriodStart: '2025-01-01',
		ratingPeriodEnd: '2025-12-31',
		notes: null,
		reportType: 'AN',
		workflowStatus: 'drafting',
		archivedAt: null
	},
	{
		id: 'due-30',
		ratedPersonId: 'p2',
		evalType: 'OER',
		raterPersonId: null,
		raterName: null,
		seniorRaterPersonId: null,
		seniorRaterName: null,
		intermediateRaterPersonId: null,
		intermediateRaterName: null,
		reviewerPersonId: null,
		reviewerName: null,
		ratingPeriodStart: '2026-04-01',
		ratingPeriodEnd: '2026-05-15',
		notes: null,
		reportType: 'AN',
		workflowStatus: 'with-rater',
		archivedAt: null
	}
];

const personnelLookup = [
	{ id: 'p1', rank: 'SGT', firstName: 'Jane', lastName: 'Smith' },
	{ id: 'p2', rank: 'CPT', firstName: 'Alex', lastName: 'Jones' }
];

function makeOrg(ratingScheme: 'view' | 'operate' = 'operate') {
	return createClientAccess({
		membershipRole: 'member',
		capabilityMap: { ...createCapabilityMap('none'), ratingScheme }
	});
}

function makeContext(modals = new ModalRegistry(), org = makeOrg()): RatingSchemePageContext {
	const data: RatingSchemePageData = {
		orgId: 'org-1',
		orgName: 'Test Org',
		ratingSchemeEntries: entries,
		personnelLookup
	};
	return new RatingSchemePageContext(data, modals, org, entries);
}

describe('RatingSchemePageView', () => {
	beforeEach(() => {
		ratingSchemeStore.load(entries, 'org-1');
	});

	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
		ratingSchemeStore.load([], 'org-test-reset');
		pageState.url = new URL(LOADED);
		pageState.shallow = null;
		pageState.state = {};
	});

	it('leaves a linked entry closed for a viewer who cannot edit it', async () => {
		pageState.url = new URL('http://localhost/org/org-1/evals?entry=due-30');
		const modals = new ModalRegistry();
		render(RatingSchemePageView, { props: { ctx: makeContext(modals, makeOrg('view')), personnelLookup } });
		await tick();

		expect(modals.isOpen('rating-modal')).toBe(false);
	});

	describe('when the toolbar is narrow', () => {
		afterEach(() => vi.unstubAllGlobals());

		async function openFilters(): Promise<HTMLElement> {
			const trigger = screen.getByRole('button', { name: 'Filters' });
			trigger.focus();
			await fireEvent.keyDown(trigger, { key: 'Enter' });
			return screen.findByRole('menu');
		}

		it('offers a viewer neither Add Entry on the row nor in Filters', async () => {
			const widths = stubToolbarWidths();
			render(RatingSchemePageView, {
				props: { ctx: makeContext(new ModalRegistry(), makeOrg('view')), personnelLookup }
			});
			await widths.foldAll();

			expect(screen.queryByRole('button', { name: 'Add Entry' })).toBeNull();
			await openFilters();
			expect(screen.queryByRole('menuitem', { name: 'Add Entry' })).toBeNull();
			expect(screen.getByRole('menuitem', { name: 'Export' })).toBeTruthy();
		});
	});
});
