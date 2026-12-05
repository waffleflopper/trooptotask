// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import type { ComponentProps } from 'svelte';
import AppShellHeader from './AppShellHeader.svelte';
import type { CapabilityMap } from '$lib/access/memberAccessShape';
import { tick } from 'svelte';
import { toastStore } from '$lib/stores/toast.svelte';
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
	it('waits for successful list recovery before bulk read so a retry cannot restore unread rows', async () => {
		let release!: (response: Response) => void;
		const delayed = new Promise<Response>((resolve) => {
			release = resolve;
		});
		let writes = 0;
		let reads = 0;
		vi.spyOn(toastStore, 'error').mockReturnValue('error-toast');
		vi.mocked(fetch).mockImplementation(async (input, options) => {
			if (String(input).includes('notification-count'))
				return notificationResponse({ ok: true, unreadNotificationCount: 2 });
			if (options?.method === 'PUT') {
				writes++;
				return notificationResponse({ success: true });
			}
			return ++reads === 1 ? notificationResponse(null, false) : delayed;
		});
		renderHeader();
		await fireEvent.click(await screen.findByRole('button', { name: '2 unread notifications' }));
		await screen.findByRole('menuitem', { name: /^Could not load notifications/ });
		expect((screen.getByRole('button', { name: 'Mark all read' }) as HTMLButtonElement).disabled).toBe(true);
		await fireEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
		expect(writes).toBe(0);
		await fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
		await fireEvent.click(screen.getByRole('button', { name: '2 unread notifications' }));
		const bulk = await screen.findByRole('button', { name: 'Mark all read' });
		expect((bulk as HTMLButtonElement).disabled).toBe(true);
		await fireEvent.click(bulk);
		expect(writes).toBe(0);
		release(notificationResponse([notification('own-note', 'Own notification')]));
		await screen.findByRole('menuitem', { name: /^Own notification/ });
		await fireEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
		await screen.findByRole('button', { name: 'Notifications' });
		await fireEvent.click(screen.getByRole('menuitem', { name: /^Own notification/ }));
		expect(writes).toBe(1);
	});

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

describe('AppShellHeader', () => {
	it('signs out by posting the logout form', async () => {
		const submitted: HTMLFormElement[] = [];
		vi.spyOn(HTMLFormElement.prototype, 'requestSubmit').mockImplementation(function (this: HTMLFormElement) {
			submitted.push(this);
		});
		renderHeader();

		await fireEvent.click(screen.getByRole('button', { name: /account menu/ }));
		await fireEvent.click(await screen.findByRole('menuitem', { name: 'Sign out' }));

		expect(submitted.map((form) => [form.getAttribute('method'), form.getAttribute('action')])).toEqual([
			['POST', '/auth/logout']
		]);
	});

	it('does not expose Unit settings in the sidebar footer for members', () => {
		renderHeader({ userRole: 'member' });

		expect(screen.queryByRole('link', { name: 'Unit settings' })).toBeNull();
	});

	it('does not show organization settings in the org switcher menu for members', async () => {
		renderHeader({ userRole: 'member' });

		await fireEvent.click(screen.getByRole('button', { name: 'Switch organization' }));

		expect(screen.queryByRole('menuitem', { name: 'Unit settings' })).toBeNull();
	});

	it('reloads the deferred notification count when the org route segment changes', async () => {
		const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url.includes('/org/org-2/') && url.includes('part=notification-count')) {
				return {
					ok: true,
					json: async () => ({ ok: true, unreadNotificationCount: 5 })
				} as Response;
			}

			if (url.includes('part=notification-count')) {
				return {
					ok: true,
					json: async () => ({ ok: true, unreadNotificationCount: 2 })
				} as Response;
			}

			return {
				ok: true,
				json: async () => ({ ok: true, organizations: [] })
			} as Response;
		});
		vi.stubGlobal('fetch', fetchMock);

		const view = renderHeader({ orgUrlSegment: 'org-1' });

		await waitFor(() =>
			expect(fetchMock).toHaveBeenCalledWith('/org/org-1/api/app-shell-chrome?part=notification-count')
		);

		await view.rerender({
			orgId: 'org-2',
			orgName: 'Second Org',
			orgUrlSegment: 'org-2',
			userRole: 'admin',
			membershipId: 'membership-2',
			capabilityMap: baseCapabilityMap,
			onToggleTheme: vi.fn(),
			isDarkTheme: false
		});

		await waitFor(() =>
			expect(fetchMock).toHaveBeenCalledWith('/org/org-2/api/app-shell-chrome?part=notification-count')
		);
	});
});

describe('person search entry points', () => {
	function peopleIndex(people: unknown[]) {
		vi.mocked(fetch).mockImplementation(async (input) => {
			const url = String(input);
			if (url.includes('notification-count')) return notificationResponse({ ok: true, unreadNotificationCount: 0 });
			if (url.endsWith('/api/personnel')) return notificationResponse({ people });
			return notificationResponse([]);
		});
	}
	const smith = { id: 'p1', slug: 'smith-john', rank: 'SGT', firstName: 'John', lastName: 'Smith', groupName: 'Alpha' };

	it('offers no search to a member who cannot see Personnel', async () => {
		peopleIndex([smith]);
		renderHeader({ capabilityMap: { ...baseCapabilityMap, personnel: 'none' } });

		await fireEvent.keyDown(window, { key: 'k', ctrlKey: true });

		expect(screen.queryByRole('button', { name: 'Find a person' })).toBeNull();
		expect(screen.queryByRole('combobox')).toBeNull();
	});
});
