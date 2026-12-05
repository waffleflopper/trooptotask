import { describe, expect, it } from 'vitest';
import {
	createSupabaseOrganizationMemberLabelsReader,
	loadOrganizationMemberLabels,
	readOrganizationMemberRows,
	type OrganizationMemberLabelRow
} from './memberLabels.server';

const LEADER = '11111111-1111-4111-8111-111111111111';
const SECOND = '22222222-2222-4222-8222-222222222222';

function row(overrides: Partial<OrganizationMemberLabelRow> = {}): OrganizationMemberLabelRow {
	return {
		user_id: LEADER,
		rank: null,
		first_name: null,
		last_name: null,
		email: null,
		name_source: null,
		...overrides
	};
}

describe('Organization member labels', () => {
	it('resolves admitted member names in one scoped read and leaves historical authors unchanged', async () => {
		const requests: Array<{ orgId: string; userIds: string[] }> = [];
		const labels = await loadOrganizationMemberLabels(
			{
				async findMembers(orgId, userIds) {
					requests.push({ orgId, userIds });
					return [
						row({
							user_id: LEADER,
							rank: ' SFC ',
							first_name: ' Dana ',
							last_name: ' Whitaker ',
							email: 'other@example.test',
							name_source: 'account'
						}),
						row({ user_id: SECOND, email: 'second@example.test' })
					];
				}
			},
			'org-1',
			[LEADER, LEADER, SECOND, 'historical author']
		);
		expect(requests).toEqual([{ orgId: 'org-1', userIds: [LEADER, SECOND] }]);
		expect([...labels]).toEqual([
			[LEADER, 'SFC Dana Whitaker'],
			[SECOND, 'second@example.test']
		]);
	});
});

function directory(rows: OrganizationMemberLabelRow[], calls: Array<{ fn: string; args: unknown }> = []) {
	return {
		rpc: (fn: string, args: unknown) => {
			calls.push({ fn, args });
			return { range: async (from: number, to: number) => ({ error: null, data: rows.slice(from, to + 1) }) };
		}
	} as never;
}

describe('the member directory read', () => {
	it('reads members past the first page of the directory', async () => {
		const filler = Array.from({ length: 1000 }, (_, i) =>
			row({
				user_id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
				email: `member${i}@example.test`
			})
		);
		const read = createSupabaseOrganizationMemberLabelsReader(
			directory([...filler, row({ rank: 'SFC', first_name: 'Dana', last_name: 'Whitaker', name_source: 'account' })]),
			'org-1'
		);
		expect((await read())[LEADER]).toBe('SFC Dana Whitaker');
	});

	it('asks only for the members it needs when it is given their ids', async () => {
		const calls: Array<{ fn: string; args: unknown }> = [];
		await readOrganizationMemberRows(directory([row()], calls), 'org-1', [LEADER]);
		await readOrganizationMemberRows(directory([row()], calls), 'org-1');
		expect(calls).toEqual([
			{ fn: 'organization_member_labels', args: { p_organization_id: 'org-1', p_user_ids: [LEADER] } },
			{ fn: 'organization_member_labels', args: { p_organization_id: 'org-1' } }
		]);
	});

	it('rejects a row the resolver should never return', async () => {
		await expect(
			readOrganizationMemberRows(directory([{ ...row(), name_source: 'guess' } as never]), 'org-1')
		).rejects.toThrow();
	});
});
