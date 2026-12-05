import { describe, expect, it } from 'vitest';
import { isRedactedPersonnelSlugConstraintError, conflictingPersonnelSlug } from './personnelSlug.server';

describe('personnel slug helpers', () => {
	it.each([undefined, null, ''])(
		'recognizes redacted DETAIL %s only for the exact named slug constraint',
		(details) => {
			expect(
				isRedactedPersonnelSlugConstraintError({
					code: '23505',
					message: 'duplicate key value violates unique constraint "personnel_org_slug_key"',
					details
				})
			).toBe(true);
		}
	);

	it.each([
		{ code: '42501', message: 'duplicate key value violates unique constraint "personnel_org_slug_key"' },
		{ message: 'duplicate key value violates unique constraint "personnel_org_slug_key"' },
		{ code: '23505', message: 'duplicate key value violates unique constraint "some_slug_key"' },
		{
			code: '23505',
			message: 'duplicate key value violates unique constraint "personnel_org_slug_key"',
			details: 'Malformed key details'
		}
	])('does not infer a redacted constraint from uncertain metadata %o', (error) => {
		expect(isRedactedPersonnelSlugConstraintError(error)).toBe(false);
	});

	it('extracts only a submitted URL rejected by the same Organization slug index', () => {
		expect(
			conflictingPersonnelSlug(
				{
					code: '23505',
					message: 'duplicate key value violates unique constraint "personnel_org_slug_key"',
					details: 'Key (organization_id, slug)=(org-a, smith-jamie) already exists.'
				},
				'org-a',
				new Set(['smith-jamie', 'rivera-monica'])
			)
		).toBe('smith-jamie');
	});

	it.each([
		['a different provider code', { code: '42501' }],
		['another unique index', { message: 'duplicate key value violates unique constraint "personnel_pkey"' }],
		['a foreign Organization', { details: 'Key (organization_id, slug)=(org-b, smith-jamie) already exists.' }],
		['an unsubmitted URL', { details: 'Key (organization_id, slug)=(org-a, private-person) already exists.' }],
		['missing key details', { details: undefined }],
		['malformed key details', { details: 'smith-jamie already exists somewhere' }]
	])('does not treat %s as a confirmed submitted slug conflict', (_reason, override) => {
		expect(
			conflictingPersonnelSlug(
				{
					code: '23505',
					message: 'duplicate key value violates unique constraint "personnel_org_slug_key"',
					details: 'Key (organization_id, slug)=(org-a, smith-jamie) already exists.',
					...override
				},
				'org-a',
				new Set(['smith-jamie'])
			)
		).toBeNull();
	});
});
