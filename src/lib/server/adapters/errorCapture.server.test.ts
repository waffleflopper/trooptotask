import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ERROR_REFERENCE_HEADER } from '$lib/errors';
import { captureHandle } from './errorCapture.server';
import { rethrowOrWrap } from './httpAdapter';

const rpc = vi.fn();
vi.mock('$lib/server/supabase', () => ({ getAdminClient: () => ({ rpc }) }));

const ORG_ID = '22222222-2222-4222-8222-222222222222';

function makeEvent(routeId = '/org/[orgId]/api/availability', method = 'POST') {
	return {
		route: { id: routeId },
		params: { orgId: 'alpha' },
		request: new Request('https://app.example.test/org/alpha/api/availability', { method }),
		locals: {
			actor: { userId: 'user-1' },
			organizationAdmissions: new Map([['alpha', Promise.resolve({ id: ORG_ID })]])
		}
	} as never;
}

function recordedCalls() {
	return rpc.mock.calls.map(([name, args]) => ({ name, ...args }));
}

beforeEach(() => {
	rpc.mockReset();
	rpc.mockResolvedValue({ data: null, error: null });
	vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('capturing a request', () => {
	it('records an unknown exception wrapped by a route and names its reference in the response header', async () => {
		const response = await captureHandle({
			event: makeEvent(),
			resolve: async () => {
				try {
					rethrowOrWrap(Object.assign(new Error('relation does not exist'), { code: '42P01' }));
				} catch (thrown) {
					expect(thrown).toMatchObject({
						status: 500,
						body: { message: 'Internal server error', errorReference: expect.any(String) }
					});
				}
				return new Response('failed', { status: 500 });
			}
		});

		const reference = response.headers.get(ERROR_REFERENCE_HEADER);
		expect(reference).toMatch(/^[0-9a-f-]{36}$/);
		expect(recordedCalls()).toEqual([
			expect.objectContaining({
				name: 'record_platform_error',
				p_reference: reference,
				p_origin: 'server',
				p_kind: 'server_exception',
				p_code: '42P01',
				p_route_id: '/org/[orgId]/api/availability',
				p_method: 'POST',
				p_http_status: 500,
				p_user_id: 'user-1',
				p_organization_id: ORG_ID
			})
		]);
	});

	it('keeps the original response when recording fails', async () => {
		rpc.mockRejectedValue(new Error('database down'));

		const response = await captureHandle({
			event: makeEvent(),
			resolve: async () => new Response('failed', { status: 500 })
		});

		expect(response.status).toBe(500);
		await expect(response.text()).resolves.toBe('failed');
	});

	it('does not record a failure of the report endpoint itself', async () => {
		const response = await captureHandle({
			event: makeEvent('/org/[orgId]/api/errors'),
			resolve: async () => new Response('', { status: 503 })
		});

		expect(response.headers.get(ERROR_REFERENCE_HEADER)).toBeNull();
		expect(rpc).not.toHaveBeenCalled();
	});
});
