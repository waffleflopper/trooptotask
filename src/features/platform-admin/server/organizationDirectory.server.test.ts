import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '$lib/server/database';
import {
	createSupabasePlatformOrganizationDirectory,
	normalizePlatformOrganizationListQuery
} from './organizationDirectory.server';

describe('normalizePlatformOrganizationListQuery', () => {
	it.each([
		[{ pages: '9999' }, { pages: 20, q: '', filter: 'all' }],
		[{ q: 'x'.repeat(300) }, { pages: 1, q: 'x'.repeat(100), filter: 'all' }]
	])('reads %j as %j', (input, expected) => {
		expect(normalizePlatformOrganizationListQuery(input)).toEqual({
			...expected,
			sort: { key: 'lastActive', direction: 'desc' }
		});
	});
});

function directoryWith(data: unknown, error: unknown = null) {
	const rpc = vi.fn(async () => ({ data, error }));
	return { rpc, directory: createSupabasePlatformOrganizationDirectory({ rpc } as unknown as SupabaseClient) };
}

describe('Organization directory provider', () => {
	it('asks for every row from the top, one page more for each page shown', async () => {
		const { directory, rpc } = directoryWith([
			{
				total_count: 60,
				all_count: 60,
				active_week_count: 0,
				quiet_count: 0,
				suspended_count: 0,
				organization_id: null,
				name: null,
				created_at: null,
				status: null,
				last_active_at: null,
				member_count: null,
				personnel_count: null,
				owner_count: null,
				owner_email: null
			}
		]);
		await directory.listOrganizations(
			normalizePlatformOrganizationListQuery({ pages: 3, q: 'Able', filter: 'quiet', sort: 'members', dir: 'asc' })
		);
		expect(rpc).toHaveBeenCalledWith('platform_list_organizations', {
			p_search: 'Able',
			p_filter: 'quiet',
			p_sort: 'members',
			p_dir: 'asc',
			p_page: 1,
			p_page_size: 75
		});
	});

	it('throws the database error instead of returning an empty list', async () => {
		const { directory } = directoryWith(null, new Error('permission denied'));
		await expect(directory.listOrganizations(normalizePlatformOrganizationListQuery())).rejects.toThrow(
			'permission denied'
		);
	});

	it('rejects a malformed row instead of showing guessed facts', async () => {
		const { directory } = directoryWith([{ total_count: 1, status: 'bogus' }]);
		await expect(directory.listOrganizations(normalizePlatformOrganizationListQuery())).rejects.toThrow();
	});
});
