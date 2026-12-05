// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { getDefaultUserOrgPreferences } from '$features/identity/contracts';
import type { ReadyAppShell } from '$features/app-shell/contracts';
import { createCapabilityMap } from '$lib/access/memberAccessShape';
import Layout from './+layout.svelte';
import { settleOnlyWithinOrganizationLifetime } from '$lib/stores/core';
import { settles } from '$lib/test-support/settles';
import type { LayoutData } from './$types';

const { pageStore, invalidate } = vi.hoisted(() => {
	let current: {
		url: URL;
		data: object;
		params: { orgId: string };
		route: { id: string };
		state: App.PageState;
		error: App.Error | null;
	} = {
		url: new URL('https://example.test/org/alpha'),
		data: {},
		params: { orgId: 'alpha' },
		route: { id: '/org/[orgId]/(dashboard)' },
		state: {},
		error: null
	};
	return {
		invalidate: vi.fn(),
		pageStore: {
			get page() {
				return current;
			},
			setPath(path: string, routeId = '/org/[orgId]/(dashboard)', error: App.Error | null = null) {
				current = {
					url: new URL(`https://example.test${path}`),
					data: {},
					params: { orgId: 'alpha' },
					route: { id: routeId },
					state: {},
					error
				};
			}
		}
	};
});
vi.mock('$app/navigation', () => ({ invalidate, goto: vi.fn(), afterNavigate: vi.fn() }));
vi.mock('$app/state', () => ({
	navigating: { to: null },
	get page() {
		return pageStore.page;
	}
}));
vi.mock('$app/env', () => ({ browser: true, dev: true, building: false, version: 'test' }));

const children = createRawSnippet(() => ({ render: () => '<section>Org child</section>' }));

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}
function workspace(userId = 'user-a', orgId = 'org-a', sessionId = 'session-1') {
	const shell: ReadyAppShell = {
		kind: 'ready',
		org: {
			id: orgId,
			urlSegment: orgId === 'org-a' ? 'alpha' : 'bravo',
			name: orgId === 'org-a' ? 'Alpha' : 'Bravo',
			disabledFeatures: []
		},
		user: {
			id: userId,
			email: `${userId}@example.test`,
			hasTwoFactor: true,
			profile: { status: 'loaded', profile: null }
		},
		member: {
			membershipId: `membership-${userId}-${orgId}`,
			role: 'member',
			capabilityMap: { ...createCapabilityMap('none'), calendar: 'view', personnel: 'view' },
			scopeSet: { kind: 'organization' },
			isOwner: false,
			isAdmin: false
		},
		state: { orgSuspended: false },
		preferences: getDefaultUserOrgPreferences(),
		announcements: [],
		whatsNew: [{ id: 'entry-newest', title: 'Update', paragraphs: ['Body'], publishedOn: '2026-10-24' }]
	};
	return {
		organizationSetup: null,
		sidebarOpen: true,
		viewer: null,
		shell,
		identitySessionScope: { userId, sessionId }
	} satisfies LayoutData;
}
beforeEach(() => {
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => Response.json({ ok: true, unreadNotificationCount: 0 }))
	);
});
afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.clearAllMocks();
	vi.unstubAllGlobals();
	vi.useRealTimers();
	pageStore.setPath('/org/alpha');
});

describe('organization layout scope lifetime', () => {
	it.each([
		['Organization', workspace('user-a', 'org-b')],
		['account', workspace('user-b')],
		['session', workspace('user-a', 'org-a', 'session-2')]
	] as const)('retires Organization work when its %s owner is replaced', async (_owner, replacement) => {
		const view = render(Layout, { data: workspace(), children });
		const retired = deferred<string>();
		const retiredWork = settleOnlyWithinOrganizationLifetime(retired.promise);

		await view.rerender({ data: replacement });
		retired.resolve('late result');

		expect(await settles(retiredWork)).toBe(false);
	});

	it('keeps Organization work through same-session refreshes', async () => {
		const view = render(Layout, { data: workspace(), children });
		const current = deferred<string>();
		const currentWork = settleOnlyWithinOrganizationLifetime(current.promise);

		await view.rerender({ data: workspace() });
		current.resolve('current result');

		await expect(currentWork).resolves.toBe('current result');
	});

	it.each([null, { userId: 'another-user', sessionId: 'session-1' }])(
		'does not mount workspace children or dispatch chrome for an invalid session binding (%j)',
		(identitySessionScope) => {
			render(Layout, { data: { ...workspace(), identitySessionScope }, children });
			expect(screen.getByRole('alert')).toBeTruthy();
			expect(screen.queryByText('Org child')).toBeNull();
			expect(fetch).not.toHaveBeenCalled();
		}
	);
});
