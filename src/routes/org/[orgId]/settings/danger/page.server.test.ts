import { describe, expect, it, beforeEach, vi } from 'vitest';
import { createReadyAppShellRouteData, createOrganizationLoadEventData } from '../../appShell.test-support';

const {
	buildRouteRequestMock,
	createSettingsSensitiveNotificationContextMock,
	createRequestSensitiveActionContextMock,
	createSupabaseOrganizationDestructionPortMock,
	createSupabaseOrganizationOwnershipTransferPortMock,
	deleteOrganizationUseCaseMock,
	loadWithContextMock,
	transferOrganizationOwnershipMock
} = vi.hoisted(() => ({
	buildRouteRequestMock: vi.fn(),
	createSettingsSensitiveNotificationContextMock: vi.fn(),
	createRequestSensitiveActionContextMock: vi.fn(),
	createSupabaseOrganizationDestructionPortMock: vi.fn(),
	createSupabaseOrganizationOwnershipTransferPortMock: vi.fn(),
	deleteOrganizationUseCaseMock: vi.fn(),
	loadWithContextMock: vi.fn(),
	transferOrganizationOwnershipMock: vi.fn()
}));

vi.mock('$lib/server/adapters/httpAdapter', async () => {
	const actual = await vi.importActual<typeof import('$lib/server/adapters/httpAdapter')>(
		'$lib/server/adapters/httpAdapter'
	);

	return {
		...actual,
		loadWithContext: loadWithContextMock
	};
});

vi.mock('$lib/server/adapters/admission.server', async () => {
	const actual = await vi.importActual<typeof import('$lib/server/adapters/admission.server')>(
		'$lib/server/adapters/admission.server'
	);
	return {
		...actual,
		buildRouteRequest: buildRouteRequestMock
	};
});
vi.mock('$lib/server/adapters/identityRequestContexts.server', async () => {
	const actual = await vi.importActual<typeof import('$lib/server/adapters/identityRequestContexts.server')>(
		'$lib/server/adapters/identityRequestContexts.server'
	);
	return {
		...actual,
		createRequestSensitiveActionContext: createRequestSensitiveActionContextMock
	};
});

vi.mock('$lib/server/adapters/settings/settingsRequestContexts.server', async () => {
	const actual = await vi.importActual<typeof import('$lib/server/adapters/settings/settingsRequestContexts.server')>(
		'$lib/server/adapters/settings/settingsRequestContexts.server'
	);
	return {
		...actual,
		createSettingsSensitiveNotificationContext: createSettingsSensitiveNotificationContextMock
	};
});

vi.mock('$features/organization/index.server', async () => {
	const actual = await vi.importActual<typeof import('$features/organization/index.server')>(
		'$features/organization/index.server'
	);
	return {
		...actual,
		createSupabaseOrganizationDestructionPort: createSupabaseOrganizationDestructionPortMock,
		deleteOrganization: deleteOrganizationUseCaseMock,
		createSupabaseOrganizationOwnershipTransferPort: createSupabaseOrganizationOwnershipTransferPortMock,
		transferOrganizationOwnership: transferOrganizationOwnershipMock
	};
});

import { actions, load } from './+page.server';
import { RequestFailure } from '$lib/errors';

const authContext = {
	auth: { kind: 'auth', orgId: 'org-1' },
	audit: { kind: 'audit' },
	notifications: { kind: 'notifications' },

	sensitiveActionAuthorizer: { kind: 'sensitive-action-authorizer' }
};

function actionEvent(
	actionName: string,
	body: URLSearchParams,
	locals: Record<string, unknown> = { user: { id: 'user-1', email: 'user@example.com' }, supabase: {} }
) {
	return {
		request: new Request(`http://localhost/org/org-1/settings/danger?/${actionName}`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body
		}),
		locals,
		cookies: {},
		getClientAddress: () => '127.0.0.1'
	} as never;
}

describe('danger settings page server', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		buildRouteRequestMock.mockResolvedValue(authContext);
		createSettingsSensitiveNotificationContextMock.mockReturnValue(authContext);
		createRequestSensitiveActionContextMock.mockReturnValue({
			auth: authContext.auth,
			audit: authContext.audit,
			sensitiveActionAuthorizer: authContext.sensitiveActionAuthorizer
		});
		createSupabaseOrganizationDestructionPortMock.mockReturnValue({ kind: 'admin-port' });
		createSupabaseOrganizationOwnershipTransferPortMock.mockReturnValue({ kind: 'transfer-port' });
		transferOrganizationOwnershipMock.mockResolvedValue({ transferSuccess: true });
		deleteOrganizationUseCaseMock.mockResolvedValue({ success: true });
	});

	it('redirects non-owners away from danger settings without reading candidates or counts', async () => {
		const findMany = vi.fn();
		const countRows = vi.fn();
		loadWithContextMock.mockImplementation(async (_locals, _cookies, _orgId, config) =>
			config.fn({
				auth: { orgId: 'org-1', role: 'admin', canManageMembers: true },
				organizationSettings: { listOwnershipCandidateMemberships: findMany, listMemberNames: async () => [] },
				unitCounts: { countRows, countRatingSchemeEntries: countRows }
			})
		);

		await expect(
			load({
				depends: () => undefined,
				cookies: {},
				...createOrganizationLoadEventData(
					createReadyAppShellRouteData({
						orgId: 'org-1',
						orgName: 'Test Org',
						orgUrlSegment: 'test-org',
						role: 'admin'
					})
				)
			} as never)
		).rejects.toMatchObject({
			status: 303,
			location: '/org/test-org/settings/general'
		});
		expect(findMany).not.toHaveBeenCalled();
		expect(countRows).not.toHaveBeenCalled();
	});

	it('preserves sensitive-action step-up details in ownership-transfer failures', async () => {
		transferOrganizationOwnershipMock.mockRejectedValue(
			new RequestFailure(403, 'Please confirm your identity before continuing.', {
				reason: 'denied.staleSession',
				requiresStepUp: true,
				stepUpPath: '/auth/mfa-verify'
			})
		);

		const result = await actions.transferOwnership(
			actionEvent(
				'transferOwnership',
				new URLSearchParams({
					newOwnerId: '11111111-1111-4111-8111-111111111111',
					confirmTransferEmail: 'new-owner@example.com'
				})
			)
		);

		expect(result).toMatchObject({
			status: 403,
			data: {
				transferError: 'Please confirm your identity before continuing.',
				reason: 'denied.staleSession',
				requiresStepUp: true,
				stepUpPath: '/auth/mfa-verify'
			}
		});
	});

	it('redirects unauthenticated users before invoking danger actions', async () => {
		await expect(
			actions.transferOwnership(actionEvent('transferOwnership', new URLSearchParams({ newOwnerId: 'user-2' }), {}))
		).rejects.toMatchObject({ status: 303, location: '/auth/login' });

		await expect(
			actions.deleteOrganization(
				actionEvent('deleteOrganization', new URLSearchParams({ confirmName: 'Test Org' }), {})
			)
		).rejects.toMatchObject({ status: 303, location: '/auth/login' });

		expect(buildRouteRequestMock).not.toHaveBeenCalled();
		expect(transferOrganizationOwnershipMock).not.toHaveBeenCalled();
		expect(deleteOrganizationUseCaseMock).not.toHaveBeenCalled();
	});
});
