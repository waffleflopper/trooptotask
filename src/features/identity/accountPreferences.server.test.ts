import { createClient } from '@supabase/supabase-js';
import type { SupabaseClient } from '$lib/server/database';
import { describe, expect, it, vi } from 'vitest';
import { createUserWritePortsContext } from '$lib/server/adapters/testContext.test-support';
import { loadUserOrgPreferences, patchUserOrgPreferences } from './accountPreferences.server';

interface SavedRow {
	id: string;
	user_id: string;
	organization_id: string;
	preferences?: unknown;
	created_at: string;
}

function provider(rows: SavedRow[] = []) {
	const state = {
		rows: structuredClone(rows),
		methods: [] as string[],
		failure: null as string | null,
		acknowledgment: undefined as unknown,
		readAcknowledgment: undefined as unknown,
		afterRead: null as (() => Promise<void>) | null,
		beforeWrite: null as (() => void) | null
	};
	const supabase = createClient('http://127.0.0.1:9', 'synthetic-key', {
		auth: { persistSession: false, autoRefreshToken: false },
		global: {
			fetch: async (input, init) => {
				const request = new Request(input, init);
				const url = new URL(request.url);
				if (url.pathname !== '/rest/v1/user_org_preferences') throw new Error(`Unexpected endpoint: ${url.pathname}`);
				state.methods.push(request.method);
				if (state.failure === request.method)
					return Response.json({ code: '42501', message: 'private provider failure' }, { status: 403 });
				const select = () =>
					state.rows.filter(
						(row) =>
							['user_id', 'organization_id'].every((column) => {
								const filter = url.searchParams.get(column);
								return !filter || filter === `eq.${row[column as keyof SavedRow]}`;
							}) &&
							(!url.searchParams.has('preferences') ||
								JSON.stringify(row.preferences) === url.searchParams.get('preferences')?.slice(3))
					);
				let selected = select();
				if (request.method === 'POST') {
					const patch = (await request.json()) as Partial<SavedRow>;
					state.beforeWrite?.();
					const row = state.rows.find(
						(row) => row.user_id === patch.user_id && row.organization_id === patch.organization_id
					);
					if (row && request.headers.get('prefer')?.includes('resolution=ignore-duplicates')) selected = [];
					else {
						if (row) Object.assign(row, patch);
						else state.rows.push({ id: 'new-row', created_at: '2026-01-01T00:00:00Z', ...patch } as SavedRow);
						selected = state.rows.filter(
							(row) => row.user_id === patch.user_id && row.organization_id === patch.organization_id
						);
					}
				}
				if (request.method === 'PATCH') {
					const patch = (await request.json()) as Partial<SavedRow>;
					state.beforeWrite?.();
					selected = select();
					selected.forEach((row) => Object.assign(row, patch));
				}
				if (request.method === 'GET' && state.readAcknowledgment !== undefined)
					return Response.json(state.readAcknowledgment);
				if (request.method !== 'GET' && state.acknowledgment !== undefined) return Response.json(state.acknowledgment);
				if (request.headers.get('accept')?.includes('vnd.pgrst.object')) {
					if (selected.length !== 1) return Response.json({ code: 'PGRST116', message: 'No row' }, { status: 406 });
					return Response.json(selected[0]);
				}
				const response = Response.json(selected);
				if (request.method === 'GET') await state.afterRead?.();
				return response;
			}
		}
	});
	return { supabase, state };
}

function row(overrides: Partial<SavedRow> = {}): SavedRow {
	return {
		id: 'saved-row',
		organization_id: 'test-org',
		user_id: 'test-user',
		created_at: '2025-01-01T00:00:00Z',
		...overrides
	};
}
function writer(supabase: SupabaseClient) {
	const ctx = createUserWritePortsContext();
	return { supabase, auth: ctx.auth, audit: { log: vi.fn() } };
}
const scope = { userId: 'test-user', orgId: 'test-org' };
const defaults = {
	calendar: {
		showStatusText: false,
		showPersonnelRoles: false,
		highlightOnboarding: true,
		showDaysLane: true,
		showEventLanes: true,
		showAssignmentLanes: true,
		groupFilter: null,
		lastStatusTypeId: null,
		viewMode: null
	},
	training: {
		selectedGroupId: null,
		selectedViewId: null,
		matrixViewMode: 'by-group',
		matrixColorAll: false,
		matrixCurrentMark: 'date',
		matrixNeedsActionOnly: false
	},
	roster: { viewMode: 'by-group' }
};

describe('Identity account/Organization preferences', () => {
	it('rejects a bound provider row with omitted preferences before dispatching any save', async () => {
		const saved = row({
			preferences: { calendar: { showStatusText: true }, training: { selectedViewId: 'retained-view' } }
		});
		const p = provider([saved]);
		p.state.readAcknowledgment = [{ user_id: scope.userId, organization_id: scope.orgId }];
		const ports = writer(p.supabase);
		await expect(loadUserOrgPreferences(p, scope)).rejects.toThrow('Invalid preference response');
		await expect(patchUserOrgPreferences(ports, { training: { selectedGroupId: 'new-group' } })).rejects.toThrow(
			'Invalid preference response'
		);
		expect(p.state.methods).not.toContain('POST');
		expect(p.state.rows).toEqual([saved]);
		expect(ports.audit.log).not.toHaveBeenCalled();
	});

	it('rejects invalid input and anonymous self actions before persistence', async () => {
		const p = provider();
		const ports = writer(p.supabase);
		await expect(patchUserOrgPreferences(ports, { calendar: { showStatusText: 'yes' } })).rejects.toMatchObject({
			status: 400
		});
		const anonymous = { ...ports, auth: { ...ports.auth, userId: '' } };
		await expect(patchUserOrgPreferences(anonymous, {})).rejects.toMatchObject({ status: 401 });
		expect(p.state.methods).toEqual([]);
	});

	it.each([
		null,
		{},
		[row({ user_id: 'peer', preferences: defaults })],
		[row({ organization_id: 'foreign', preferences: defaults })],
		[row({ preferences: {} })],
		[row({ preferences: { ...defaults, calendar: { ...defaults.calendar, showStatusText: true } } })],
		[row({ preferences: defaults }), row({ preferences: defaults })]
	])(
		'rejects missing, unbound or mismatched write acknowledgment without a success audit: %j',
		async (acknowledgment) => {
			const p = provider();
			p.state.acknowledgment = acknowledgment;
			const ports = writer(p.supabase);
			await expect(patchUserOrgPreferences(ports, {})).rejects.toThrow();
			expect(ports.audit.log).not.toHaveBeenCalled();
		}
	);

	it('leaves a failed save visible and preserves stored choices through an explicit retry', async () => {
		const p = provider([row({ preferences: defaults })]);
		const ports = writer(p.supabase);
		p.state.failure = 'PATCH';
		await expect(patchUserOrgPreferences(ports, { training: { selectedViewId: 'view-2' } })).rejects.toThrow(
			'Unable to confirm'
		);
		expect(p.state.rows[0].preferences).toEqual(defaults);
		expect(ports.audit.log).not.toHaveBeenCalled();
		p.state.failure = null;
		await expect(patchUserOrgPreferences(ports, { training: { selectedViewId: 'view-2' } })).resolves.toMatchObject({
			training: { selectedViewId: 'view-2' }
		});
	});
});
