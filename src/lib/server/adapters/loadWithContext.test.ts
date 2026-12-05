import type { FeatureKey } from '$lib/access/featureSwitches';
import { describe, it, expect, vi } from 'vitest';
import { isHttpError } from '@sveltejs/kit';
import { createTestAuthContext, createTestAuditPort } from './inMemory.test-support';
import { loadWithContextCore } from './httpAdapter';
import { POLICY_ACTION_CATALOG } from '$lib/access/policyEvaluator';

function buildRequest(overrides?: {
	auth?: Parameters<typeof createTestAuthContext>[0];
	disabledFeatures?: FeatureKey[];
}) {
	return {
		auth: createTestAuthContext(overrides?.auth),
		audit: createTestAuditPort(),
		disabledFeatures: overrides?.disabledFeatures ?? []
	};
}

describe('loadWithContextCore', () => {
	it('turns denied page loads into SvelteKit 403 errors without selecting collaborators', async () => {
		const request = buildRequest({
			auth: {
				role: 'member',
				isPrivileged: false,
				capabilityMap: {
					calendar: 'none',
					personnel: 'view',
					training: 'none',
					criticalTasks: 'none',
					onboarding: 'none',
					ratingScheme: 'none'
				},
				scopeSet: { kind: 'organization' }
			}
		});
		const selectContext = vi.fn(() => undefined);
		const operation = vi.fn(async () => ({ items: [] }));

		try {
			await loadWithContextCore(
				request,
				{
					policyAction: POLICY_ACTION_CATALOG.personnel.readSensitiveRecords,
					policyResource: { kind: 'organization' },
					fn: operation
				},
				selectContext
			);
			throw new Error('Expected loadWithContextCore to throw');
		} catch (err) {
			expect(isHttpError(err)).toBe(true);
			expect(err).toMatchObject({
				status: 403,
				body: {
					message:
						"You don't have permission. This requires Personnel can manage permissions. Talk to your organization owner or admin."
				}
			});
		}
		expect(selectContext).not.toHaveBeenCalled();
		expect(operation).not.toHaveBeenCalled();
	});
});

describe('loadWithContextCore with defer: true', () => {
	it('rejects denied policies through the data promise without selecting collaborators', async () => {
		const request = buildRequest({
			auth: {
				role: 'member',
				isPrivileged: false,
				capabilityMap: {
					calendar: 'none',
					personnel: 'none',
					training: 'none',
					criticalTasks: 'none',
					onboarding: 'none',
					ratingScheme: 'none'
				},
				scopeSet: { kind: 'organization' }
			}
		});
		const selectContext = vi.fn(() => undefined);
		const operation = vi.fn(async () => ({ items: [] }));

		const { data } = loadWithContextCore(
			request,
			{
				policyAction: POLICY_ACTION_CATALOG.training.viewRecords,
				policyResource: { kind: 'organization' },
				fn: operation,
				defer: true
			},
			selectContext
		);

		try {
			await data;
			throw new Error('Expected deferred load to reject');
		} catch (err) {
			expect(isHttpError(err)).toBe(true);
			expect(err).toMatchObject({
				status: 403,
				body: {
					message:
						"You don't have permission. This requires Training can view permissions. Talk to your organization owner or admin."
				}
			});
		}
		expect(selectContext).not.toHaveBeenCalled();
		expect(operation).not.toHaveBeenCalled();
	});
});

describe('load failure boundaries', () => {
	const providerError = () => Object.assign(new Error('User not found'), { name: 'AuthApiError', status: 404 });
	const loadThrowing = (err: Error) => ({
		policyAction: POLICY_ACTION_CATALOG.identity.viewDashboard,
		fn: async () => {
			throw err;
		}
	});

	it('does not adopt the status of a provider error', async () => {
		const err = providerError();
		await expect(loadWithContextCore(buildRequest(), loadThrowing(err), () => undefined)).rejects.toBe(err);
	});
});

describe('deferred loads that SvelteKit discards', () => {
	const noAccess = {
		role: 'member',
		isPrivileged: false,
		capabilityMap: {
			calendar: 'none',
			personnel: 'none',
			training: 'none',
			criticalTasks: 'none',
			onboarding: 'none',
			ratingScheme: 'none'
		},
		scopeSet: { kind: 'organization' }
	} as const;
	const viewTraining = {
		policyAction: POLICY_ACTION_CATALOG.training.viewRecords,
		policyResource: { kind: 'organization' },
		fn: async () => ({ items: [] }),
		defer: true
	} as const;

	async function unhandledRejectionsWhileUnawaited(start: () => unknown) {
		const reasons: unknown[] = [];
		const record = (reason: unknown) => reasons.push(reason);
		process.on('unhandledRejection', record);
		try {
			start();
			await new Promise((resolve) => setTimeout(resolve, 10));
		} finally {
			process.off('unhandledRejection', record);
		}
		return reasons;
	}

	it('does not crash the process when a denied loadWithContextCore result is never awaited', async () => {
		let data!: Promise<unknown>;
		const reasons = await unhandledRejectionsWhileUnawaited(() => {
			({ data } = loadWithContextCore(buildRequest({ auth: noAccess }), viewTraining, () => undefined));
		});

		expect(reasons).toEqual([]);
		await expect(data).rejects.toMatchObject({ status: 403 });
	});
});

it.each([false, true])('returns the fresh feature-off page error before loading data, deferred=%s', (defer) => {
	const request = buildRequest({ disabledFeatures: ['training'] });
	const selectContext = vi.fn();
	const fn = vi.fn(async () => ({ records: ['protected'] }));
	try {
		loadWithContextCore(
			request,
			{ policyAction: POLICY_ACTION_CATALOG.training.viewRecords, defer, fn },
			selectContext
		);
		throw new Error('Expected a feature-off denial');
	} catch (err) {
		expect(err).toMatchObject({
			status: 403,
			body: {
				message:
					'This organization has turned off Training. Speak with the organization owner to have it turned back on.',
				featureOff: 'training'
			}
		});
	}
	expect(selectContext).not.toHaveBeenCalled();
	expect(fn).not.toHaveBeenCalled();
});
