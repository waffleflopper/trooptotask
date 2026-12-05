// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import type { ComponentProps } from 'svelte';
import AppShellHeader from './AppShellHeader.svelte';
import type { CapabilityMap } from '$lib/access/memberAccessShape';
import { tick } from 'svelte';
import { resetHistory } from '../personSearchHistory.test-support.svelte';

const { pageStore } = vi.hoisted(() => {
	let current = {
		url: new URL('https://example.test/org/org-1/personnel'),
		data: {} as Record<string, unknown>
	};

	return {
		pageStore: {
			get page() {
				return current;
			},
			setPath(pathname: string, data: Record<string, unknown> = {}) {
				current = {
					url: new URL(`https://example.test${pathname}`),
					data
				};
			}
		}
	};
});

const navigation = vi.hoisted(() => ({ to: null as { url: URL } | null }));
vi.mock('$app/state', async () => {
	const history = await import('../personSearchHistory.test-support.svelte');
	return {
		get navigating() {
			return navigation;
		},
		get page() {
			const current = pageStore.page;
			return {
				get url() {
					return current.url;
				},
				get data() {
					return current.data;
				},
				get state() {
					return history.page.state;
				},
				get shallow() {
					return history.page.shallow;
				}
			};
		}
	};
});

const { goto, invalidate } = vi.hoisted(() => {
	return { goto: vi.fn(), invalidate: vi.fn(async () => {}) };
});

vi.mock('$app/navigation', async () => {
	const history = await import('../personSearchHistory.test-support.svelte');
	return {
		goto: (...args: [string, { shallow?: boolean }?]) => (args[1]?.shallow ? history.goto(...args) : goto(...args)),
		invalidate,
		afterNavigate: vi.fn()
	};
});

const baseCapabilityMap: CapabilityMap = {
	calendar: 'view',
	personnel: 'view',
	training: 'none',
	criticalTasks: 'none',
	onboarding: 'none',
	ratingScheme: 'none'
};

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.useRealTimers();
	pageStore.setPath('/org/org-1/personnel');
	resetHistory();
	navigation.to = null;
	setWindowSize(1024, 768);
});

beforeEach(() => {
	vi.stubGlobal(
		'fetch',
		vi.fn(async (input: RequestInfo | URL) => {
			const url = String(input);

			if (url.includes('part=notification-count')) {
				return {
					ok: true,
					json: async () => ({ ok: true, unreadNotificationCount: 2 })
				};
			}

			if (url.includes('part=organization-switcher')) {
				return {
					ok: true,
					json: async () => ({ ok: true, organizations: [] })
				};
			}

			return {
				ok: true,
				json: async () => []
			};
		})
	);
});

function renderHeader(overrides: Partial<ComponentProps<typeof AppShellHeader>> = {}) {
	return render(AppShellHeader, {
		props: {
			orgId: 'org-1',
			userId: 'account-1',
			orgName: 'Test Org',
			userRole: 'admin',
			membershipId: 'membership-1',
			capabilityMap: baseCapabilityMap,
			disabledFeatures: [],
			account: {
				email: 'dana@example.test',
				hasTwoFactor: true,
				profile: { status: 'loaded', profile: { rank: 'SFC', firstName: 'Dana', lastName: 'Whitaker' } }
			},
			onToggleTheme: vi.fn(),
			isDarkTheme: false,
			...overrides
		}
	});
}

function notificationResponse(body: unknown, ok = true): Response {
	return { ok, json: async () => body } as Response;
}

function notification(id: string, title: string, link: string | null = null) {
	return { id, title, message: null, link, read: false, created_at: '2026-09-30T10:00:00Z' };
}

function setWindowSize(width: number, height: number) {
	(
		window as unknown as { happyDOM: { setWindowSize(size: { width: number; height: number }): void } }
	).happyDOM.setWindowSize({ width, height });
}

describe('notification recovery', () => {
	it('discards a delayed A list after switching to B', async () => {
		let release!: (response: Response) => void;
		const delayed = new Promise<Response>((resolve) => {
			release = resolve;
		});
		vi.mocked(fetch).mockImplementation(async (input) => {
			const url = String(input);
			if (url.includes('notification-count')) return notificationResponse({ ok: true, unreadNotificationCount: 1 });
			if (url === '/org/org-1/api/notifications') return delayed;
			return notificationResponse([notification('b-note', 'B private notification')]);
		});
		const view = renderHeader();
		await fireEvent.click(await screen.findByRole('button', { name: '1 unread notifications' }));
		await view.rerender({ orgId: 'org-2', orgName: 'Second Org', membershipId: 'membership-2' });
		await fireEvent.click(await screen.findByRole('button', { name: '1 unread notifications' }));
		await screen.findByRole('menuitem', { name: /^B private notification/ });
		release(notificationResponse([notification('a-note', 'A private notification')]));
		await delayed;
		await tick();
		await tick();
		expect(screen.queryByRole('menuitem', { name: /^A private notification/ })).toBeNull();
		expect(screen.getByRole('menuitem', { name: /^B private notification/ })).toBeTruthy();
	});

	it('does not apply an old A read or navigate again after switching to B', async () => {
		let release!: (response: Response) => void;
		const delayed = new Promise<Response>((resolve) => {
			release = resolve;
		});
		vi.mocked(fetch).mockImplementation(async (input, options) => {
			const url = String(input);
			if (url.includes('notification-count')) return notificationResponse({ ok: true, unreadNotificationCount: 2 });
			if (options?.method === 'PUT') return delayed;
			return notificationResponse([notification('a-note', 'A private notification', '/org/org-1/settings/general')]);
		});
		const view = renderHeader();
		await fireEvent.click(await screen.findByRole('button', { name: '2 unread notifications' }));
		await fireEvent.click(await screen.findByRole('menuitem', { name: /^A private notification/ }));
		await view.rerender({ orgId: 'org-2', orgName: 'Second Org', membershipId: 'membership-2' });
		await screen.findByRole('button', { name: '2 unread notifications' });
		release(notificationResponse({ success: true }));
		await delayed;
		await tick();
		await tick();
		expect(screen.getByRole('button', { name: '2 unread notifications' })).toBeTruthy();
		expect(goto.mock.calls).toEqual([['/org/org-1/settings/general']]);
	});
});
