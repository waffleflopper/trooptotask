import { z } from 'zod';
import { settleOnlyWithinOrganizationLifetime } from './lifetime.svelte';
import { buildRequestError } from './ports';

const archiveResult = z.object({ archivedAt: z.string().nullable() });
const usageResult = z.record(z.string(), z.number());

export type CatalogUsage = Readonly<Record<string, number>>;

export async function putCatalogArchive(
	orgId: string,
	resource: 'training-types' | 'status-types',
	id: string,
	archived: boolean
): Promise<string | null> {
	const url = `/org/${orgId}/api/${resource}/archive`;
	const res = await settleOnlyWithinOrganizationLifetime(
		fetch(url, {
			method: 'PUT',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ id, archived })
		})
	);
	if (!res.ok) throw await settleOnlyWithinOrganizationLifetime(buildRequestError(res, 'PUT', url));
	return archiveResult.parse(await settleOnlyWithinOrganizationLifetime(res.json())).archivedAt;
}

export async function getCatalogUsage(
	orgId: string,
	resource: 'training-types' | 'status-types'
): Promise<CatalogUsage> {
	const url = `/org/${orgId}/api/${resource}/usage`;
	const res = await settleOnlyWithinOrganizationLifetime(fetch(url));
	if (!res.ok) throw await settleOnlyWithinOrganizationLifetime(buildRequestError(res, 'GET', url));
	return usageResult.parse(await settleOnlyWithinOrganizationLifetime(res.json()));
}
