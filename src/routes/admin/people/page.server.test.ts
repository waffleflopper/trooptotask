import { expect, it, vi } from 'vitest';
const { createOperations } = vi.hoisted(() => ({ createOperations: vi.fn() }));
vi.mock('$features/platform-admin/index.server', () => ({ createPlatformPeopleOperations: createOperations }));
import { load } from './+page.server';

it('admits the request before reading filters', async () => {
	createOperations.mockRejectedValueOnce({ status: 403 });
	const readUrl = vi.fn();
	await expect(
		load({
			get url() {
				return readUrl();
			}
		} as never)
	).rejects.toMatchObject({ status: 403 });
	expect(readUrl).not.toHaveBeenCalled();
});
