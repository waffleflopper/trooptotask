// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ratingSchemeStore } from '$features/rating-scheme/stores/ratingScheme.svelte';
import { ModalRegistry } from '$lib/utils/modalRegistry.svelte';
import RatingSchemeModals from './RatingSchemeModals.svelte';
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

const personnelLookup = [
	{ id: 'rated-1', rank: 'SGT', lastName: 'Rated', firstName: 'Riley' },
	{ id: 'rater-1', rank: 'SSG', lastName: 'Rater', firstName: 'Robin' },
	{ id: 'senior-1', rank: 'SFC', lastName: 'Senior', firstName: 'Sam' }
];

describe('RatingSchemeModals edit feedback', () => {
	beforeEach(() => ratingSchemeStore.load([{ ...entry }], 'org-1'));

	afterEach(() => {
		cleanup();
		ratingSchemeStore.load([], 'org-cleanup');
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('updates the listed entry in place from the archive response', async () => {
		const archivedAt = '2026-06-01T00:00:00.000Z';
		const fetched: string[] = [];
		vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
			fetched.push(`${input} ${init.body}`);
			return Response.json({ changed: true, entry: { ...entry, archivedAt, organization_id: 'org-1' } });
		});
		const modals = new ModalRegistry();
		modals.open('rating-modal', { entry });
		render(RatingSchemeModals, {
			props: { orgId: 'org-1', modals, personnelLookup, onRequestDeletion: async () => false }
		});

		await fireEvent.click(screen.getByRole('button', { name: 'Archive' }));

		await waitFor(() => expect(screen.getByRole('button', { name: 'Restore to rating scheme' })).toBeTruthy());
		expect(fetched).toEqual(['/org/org-1/api/rating-scheme/entry-1/archive {"archived":true}']);
		expect(ratingSchemeStore.items.map((item) => item.archivedAt)).toEqual([archivedAt]);
		expect(modals.isOpen('rating-modal')).toBe(true);
	});
});
