// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import type { ComponentProps } from 'svelte';
import AppShellHeader from './AppShellHeader.svelte';
import BannerStack from './BannerStack.svelte';
import type { CapabilityMap } from '$lib/access/memberAccessShape';
import { createRawSnippet, tick } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { resetHistory } from '../personSearchHistory.test-support.svelte';
import { toastStore } from '$lib/stores/toast.svelte';
import { PHONE_QUERY } from '$lib/hooks/is-mobile.svelte';
import { TOUCH_TABLET_QUERY } from '$lib/components/ui/sidebar';

const { pageStore } = vi.hoisted(() => {
	let current = {
		url: new URL('https://example.test/org/org-1/personnel'),
		data: {} as Record<string, unknown>,
		route: { id: '/org/[orgId]/personnel' }
	};

	return {
		pageStore: {
			get page() {
				return current;
			},
			setPath(pathname: string, data: Record<string, unknown> = {}, route = '/personnel') {
				current = {
					url: new URL(`https://example.test${pathname}`),
					data,
					route: { id: `/org/[orgId]${route}` }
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
				get route() {
					return current.route;
				},
				params: {},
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
	document.cookie = 'sidebar:state=; path=/; max-age=0';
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
			unreadNotificationCount: Promise.resolve(2),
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
	return {
		id,
		user_id: 'account-1',
		organization_id: 'org-1',
		title,
		message: null,
		link,
		read: false,
		created_at: '2026-09-30T10:00:00Z'
	};
}

function setWindowSize(width: number, height: number) {
	(
		window as unknown as { happyDOM: { setWindowSize(size: { width: number; height: number }): void } }
	).happyDOM.setWindowSize({ width, height });
}

// happy-dom cannot evaluate the shell's compound media queries, so each screen says which of them it matches.
function useScreen(...matching: string[]) {
	vi.stubGlobal('matchMedia', (query: string) => ({
		matches: matching.includes(query),
		addEventListener: vi.fn(),
		removeEventListener: vi.fn()
	}));
}

const usePhone = () => useScreen(PHONE_QUERY);

const twoUnits = async (input: RequestInfo | URL) =>
	String(input).includes('part=organization-switcher')
		? notificationResponse({
				ok: true,
				organizations: [
					{ id: 'org-1', name: 'Test Org', role: 'owner' },
					{ id: 'org-2', name: 'Second Org', role: 'member' }
				]
			})
		: notificationResponse([]);

const everyLane: CapabilityMap = {
	calendar: 'configure',
	personnel: 'view',
	training: 'view',
	criticalTasks: 'view',
	onboarding: 'view',
	ratingScheme: 'view'
};

describe('announcement placement', () => {
	it('puts the banner first in the page content, so a phone scrolls it away with the page', () => {
		renderHeader({ banner: createRawSnippet(() => ({ render: () => '<div>Maintenance tonight</div>' })) });

		expect(screen.getByRole('main').firstElementChild).toHaveTextContent('Maintenance tonight');
	});

	it.each([
		{ screenName: 'phone', phone: true, watched: 0 },
		{ screenName: 'tablet or desktop', phone: false, watched: 1 }
	])('reserves shell height for the banner only when it is pinned ($screenName)', ({ phone, watched }) => {
		const observe = vi.fn();
		vi.stubGlobal(
			'ResizeObserver',
			class {
				observe = observe;
				disconnect = vi.fn();
			}
		);
		vi.stubGlobal('matchMedia', () => ({ matches: phone, addEventListener: vi.fn(), removeEventListener: vi.fn() }));

		render(BannerStack, { children: createRawSnippet(() => ({ render: () => '<div>Notice</div>' })) });

		expect(observe).toHaveBeenCalledTimes(watched);
	});
});

describe('switching Unit', () => {
	it('opens the same section in the other Unit and drops the record and its query', async () => {
		pageStore.setPath('/org/org-1/personnel/verify-able/log?entry=note-1');
		vi.mocked(fetch).mockImplementation(async (input) =>
			String(input).includes('part=organization-switcher')
				? notificationResponse({
						ok: true,
						organizations: [
							{ id: 'org-1', name: 'Test Org', role: 'admin' },
							{ id: 'org-2', name: 'Second Org', role: 'member' }
						]
					})
				: notificationResponse([])
		);
		renderHeader();

		await fireEvent.click(screen.getByRole('button', { name: 'Switch unit' }));
		await fireEvent.click(await screen.findByRole('menuitem', { name: /Second Org/ }));

		expect(goto).toHaveBeenCalledWith('/org/org-2/personnel');
	});
});

describe('notification recovery', () => {
	it('discards a delayed A list after switching to B', async () => {
		let release!: (response: Response) => void;
		const delayed = new Promise<Response>((resolve) => {
			release = resolve;
		});
		vi.mocked(fetch).mockImplementation(async (input) => {
			const url = String(input);
			if (url === '/org/org-1/api/notifications') return delayed;
			return notificationResponse([notification('b-note', 'B private notification')]);
		});
		const view = renderHeader({ unreadNotificationCount: Promise.resolve(1) });
		await fireEvent.click(await screen.findByRole('button', { name: '1 unread notifications' }));
		await view.rerender({
			orgId: 'org-2',
			orgName: 'Second Org',
			membershipId: 'membership-2',
			unreadNotificationCount: Promise.resolve(1)
		});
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
			if (options?.method === 'PUT') return delayed;
			return notificationResponse([notification('a-note', 'A private notification', '/org/org-1/settings/general')]);
		});
		const view = renderHeader();
		await fireEvent.click(await screen.findByRole('button', { name: '2 unread notifications' }));
		await fireEvent.click(await screen.findByRole('menuitem', { name: /^A private notification/ }));
		await view.rerender({
			orgId: 'org-2',
			orgName: 'Second Org',
			membershipId: 'membership-2',
			unreadNotificationCount: Promise.resolve(2)
		});
		await screen.findByRole('button', { name: '2 unread notifications' });
		release(notificationResponse({ success: true }));
		await delayed;
		await tick();
		await tick();
		expect(screen.getByRole('button', { name: '2 unread notifications' })).toBeTruthy();
		expect(goto.mock.calls).toEqual([['/org/org-1/settings/general']]);
	});
});

describe('streamed notification count', () => {
	it('shows the count sent with the page without asking the server again', async () => {
		renderHeader({ unreadNotificationCount: Promise.resolve(3) });
		await screen.findByRole('button', { name: '3 unread notifications' });
		expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url))).not.toContainEqual(
			expect.stringContaining('notification-count')
		);
	});

	it('treats a failed count as failed and retries when the bell opens', async () => {
		renderHeader({ unreadNotificationCount: Promise.resolve(null) });
		await tick();
		await fireEvent.click(screen.getByRole('button', { name: 'Notifications' }));
		await screen.findByRole('button', { name: '2 unread notifications', hidden: true });
	});
});

describe('marking notifications read', () => {
	function rejectWrites() {
		let release!: (response: Response) => void;
		const write = new Promise<Response>((resolve) => {
			release = resolve;
		});
		vi.mocked(fetch).mockImplementation(async (_input, options) =>
			options?.method === 'PUT' ? write : notificationResponse([notification('a-note', 'Unread notification')])
		);
		return () => release(notificationResponse({ success: false }, false));
	}

	it('clears one unread at once and restores it when the server refuses', async () => {
		const fail = rejectWrites();
		renderHeader({ unreadNotificationCount: Promise.resolve(1) });
		await fireEvent.click(await screen.findByRole('button', { name: '1 unread notifications' }));
		await fireEvent.click(await screen.findByRole('menuitem', { name: /^Unread notification/ }));
		expect(screen.getByRole('button', { name: 'Notifications' })).toBeTruthy();
		fail();
		await screen.findByRole('button', { name: '1 unread notifications' });
	});

	it('clears every unread at once and restores them when the server refuses', async () => {
		const fail = rejectWrites();
		renderHeader({ unreadNotificationCount: Promise.resolve(4) });
		await fireEvent.click(await screen.findByRole('button', { name: '4 unread notifications' }));
		await screen.findByRole('menuitem', { name: /^Unread notification/ });
		await fireEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
		expect(screen.getByRole('button', { name: 'Notifications' })).toBeTruthy();
		fail();
		await screen.findByRole('button', { name: '4 unread notifications' });
	});
});

describe('deleting a notification', () => {
	const deletes = () => vi.mocked(fetch).mock.calls.filter(([, options]) => options?.method === 'DELETE');

	async function deleteFromBell() {
		const undoable = vi.spyOn(toastStore, 'undoable');
		const view = renderHeader({ unreadNotificationCount: Promise.resolve(1) });
		await fireEvent.click(await screen.findByRole('button', { name: '1 unread notifications' }));
		await screen.findByRole('menuitem', { name: /^Unread notification/ });
		await fireEvent.click(screen.getByRole('menuitem', { name: 'Delete notification: Unread notification' }));
		const [message, undo, commit] = undoable.mock.calls.at(-1)!;
		expect(message).toBe('Notification deleted');
		return { view, undo, commit };
	}

	it('hides it at once, sends nothing until the toast closes, and Undo brings it back', async () => {
		vi.mocked(fetch).mockImplementation(async () =>
			notificationResponse([notification('a-note', 'Unread notification')])
		);
		const { undo } = await deleteFromBell();

		expect(screen.queryByRole('menuitem', { name: /^Unread notification/ })).toBeNull();
		expect(screen.getByRole('button', { name: 'Notifications' })).toBeTruthy();
		expect(deletes()).toEqual([]);

		undo();
		await tick();
		expect(screen.getByRole('menuitem', { name: /^Unread notification/ })).toBeTruthy();
		expect(screen.getByRole('button', { name: '1 unread notifications' })).toBeTruthy();
		expect(deletes()).toEqual([]);
	});

	it('keeps it gone when the list refreshes before the toast closes', async () => {
		let deleted = false;
		const sent = Promise.withResolvers<void>();
		vi.mocked(fetch).mockImplementation(async (_input, options) => {
			if (options?.method === 'DELETE') {
				deleted = true;
				sent.resolve();
				return notificationResponse({ success: true });
			}
			return notificationResponse(deleted ? [] : [notification('a-note', 'Unread notification')]);
		});
		const { view, commit } = await deleteFromBell();

		view.component.refreshNotifications();
		await tick();
		commit();
		await sent.promise;
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(screen.queryByRole('menuitem', { name: /^Unread notification/ })).toBeNull();
		expect(screen.getByRole('button', { name: 'Notifications' })).toBeTruthy();
	});

	function serverWithOneUnread(id: string) {
		let deleted = false;
		const sent = Promise.withResolvers<void>();
		vi.mocked(fetch).mockImplementation(async (input, options) => {
			if (options?.method === 'DELETE') {
				deleted = true;
				sent.resolve();
				return notificationResponse({ success: true });
			}
			if (String(input).includes('part=notification-count')) {
				return notificationResponse({ ok: true, unreadNotificationCount: deleted ? 0 : 1 });
			}
			return notificationResponse(deleted ? [] : [notification(id, 'Unread notification')]);
		});
		return sent.promise;
	}

	const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

	it('settles the unread count when a refresh emptied the list before the toast closed', async () => {
		const sent = serverWithOneUnread('closed-bell-note');
		const { view, commit } = await deleteFromBell();
		await fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
		await settled();
		expect(screen.queryByRole('menu')).toBeNull();

		view.component.refreshNotifications();
		await settled();
		expect(screen.getByRole('button', { name: 'Notifications' })).toBeTruthy();

		commit();
		await sent;
		await settled();
		expect(screen.getByRole('button', { name: 'Notifications' })).toBeTruthy();
	});

	it('keeps a pending delete across a header remount and settles the new header', async () => {
		const sent = serverWithOneUnread('remount-note');
		const { view, commit } = await deleteFromBell();
		view.unmount();

		renderHeader({ unreadNotificationCount: Promise.resolve(1) });
		await fireEvent.click(await screen.findByRole('button', { name: 'Notifications' }));
		await screen.findByText('No notifications');

		commit();
		await sent;
		await settled();
		expect(screen.getByRole('button', { name: 'Notifications' })).toBeTruthy();
		expect(screen.queryByRole('menuitem', { name: /^Unread notification/ })).toBeNull();
	});

	function pageHide(persisted: boolean) {
		window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted }));
	}

	it('sends a pending delete when the page unloads', async () => {
		vi.mocked(fetch).mockImplementation(async () =>
			notificationResponse([notification('unload-note', 'Unread notification')])
		);
		const { undo } = await deleteFromBell();

		pageHide(false);
		undo();

		expect(deletes()).toEqual([
			[
				'/org/org-1/api/notifications',
				expect.objectContaining({ body: JSON.stringify({ id: 'unload-note' }), keepalive: true })
			]
		]);
	});

	it('does not send a delete again when the page unloads while it is in flight', async () => {
		const response = Promise.withResolvers<Response>();
		vi.mocked(fetch).mockImplementation(async (_input, options) =>
			options?.method === 'DELETE'
				? response.promise
				: notificationResponse([notification('in-flight-note', 'Unread notification')])
		);
		const { commit } = await deleteFromBell();

		commit();
		pageHide(false);

		expect(deletes()).toHaveLength(1);
		expect(deletes()[0][1]).toHaveProperty('keepalive', true);
		response.resolve(notificationResponse({ success: true }));
		await settled();
	});

	it('keeps Undo working when the page is kept for back and forward', async () => {
		vi.mocked(fetch).mockImplementation(async () =>
			notificationResponse([notification('cached-note', 'Unread notification')])
		);
		const { undo } = await deleteFromBell();

		pageHide(true);
		undo();
		await tick();

		expect(deletes()).toEqual([]);
		expect(screen.getByRole('menuitem', { name: /^Unread notification/ })).toBeTruthy();
		expect(screen.getByRole('button', { name: '1 unread notifications' })).toBeTruthy();
	});

	it('stops counting a pending delete as unread once everything is marked read', async () => {
		let markedRead = false;
		vi.mocked(fetch).mockImplementation(async (input, options) => {
			if (options?.method === 'PUT') {
				markedRead = true;
				return notificationResponse({ success: true });
			}
			if (String(input).includes('part=notification-count')) {
				return notificationResponse({ ok: true, unreadNotificationCount: markedRead ? 1 : 2 });
			}
			return notificationResponse([
				notification('kept-note', 'Kept notification'),
				notification('marked-note', 'Unread notification')
			]);
		});
		const undoable = vi.spyOn(toastStore, 'undoable');
		const view = renderHeader({ unreadNotificationCount: Promise.resolve(2) });
		await fireEvent.click(await screen.findByRole('button', { name: '2 unread notifications' }));
		await screen.findByRole('menuitem', { name: /^Unread notification/ });
		await fireEvent.click(screen.getByRole('menuitem', { name: 'Delete notification: Unread notification' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
		await settled();

		view.component.refreshNotifications();
		await settled();
		expect(screen.getByRole('button', { name: '1 unread notifications' })).toBeTruthy();
		undoable.mock.calls.at(-1)![1]();
	});

	it('counts a pending delete again when Mark all read fails while the delete is in flight', async () => {
		const markRead = Promise.withResolvers<Response>();
		const deleteResponse = Promise.withResolvers<Response>();
		vi.mocked(fetch).mockImplementation(async (input, options) => {
			if (options?.method === 'PUT') return markRead.promise;
			if (options?.method === 'DELETE') return deleteResponse.promise;
			if (String(input).includes('part=notification-count')) {
				return notificationResponse({ ok: true, unreadNotificationCount: 2 });
			}
			return notificationResponse([
				notification('rollback-kept', 'Kept notification'),
				notification('rollback-note', 'Unread notification')
			]);
		});
		const undoable = vi.spyOn(toastStore, 'undoable');
		renderHeader({ unreadNotificationCount: Promise.resolve(2) });
		await fireEvent.click(await screen.findByRole('button', { name: '2 unread notifications' }));
		await screen.findByRole('menuitem', { name: /^Unread notification/ });
		await fireEvent.click(screen.getByRole('menuitem', { name: 'Delete notification: Unread notification' }));
		await fireEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
		undoable.mock.calls.at(-1)![2]();

		markRead.resolve(notificationResponse({}, false));
		await settled();
		expect(screen.getByRole('button', { name: '1 unread notifications' })).toBeTruthy();

		deleteResponse.resolve(notificationResponse({ success: true }));
		await settled();
	});

	it('hides and stops counting an account-wide pending delete in another unit', async () => {
		let deleted = false;
		const sent = Promise.withResolvers<void>();
		vi.mocked(fetch).mockImplementation(async (input, options) => {
			if (options?.method === 'DELETE') {
				deleted = true;
				sent.resolve();
				return notificationResponse({ success: true });
			}
			if (String(input).includes('part=notification-count')) {
				return notificationResponse({ ok: true, unreadNotificationCount: deleted ? 0 : 1 });
			}
			const reply = { ...notification('account-note', 'Unread notification'), organization_id: null };
			return notificationResponse(deleted ? [] : [reply]);
		});
		const { view, commit } = await deleteFromBell();

		await view.rerender({
			orgId: 'org-2',
			orgName: 'Second Org',
			membershipId: 'membership-2',
			unreadNotificationCount: Promise.resolve(1)
		});
		await settled();
		expect(screen.getByRole('button', { name: 'Notifications' })).toBeTruthy();

		commit();
		await sent.promise;
		await settled();
		expect(screen.getByRole('button', { name: 'Notifications' })).toBeTruthy();
	});
});

describe('pending navigation', () => {
	const currentLinks = () =>
		screen
			.getAllByRole('link', { current: 'page' })
			.filter((link) => link.closest('[data-sidebar="content"]'))
			.map((link) => link.textContent?.trim());

	it('highlights the target while it loads', () => {
		navigation.to = { url: new URL('https://example.test/org/org-1/calendar') };
		renderHeader();
		expect(currentLinks()).toEqual(['Calendar']);
	});

	it('highlights the committed page when nothing is pending', () => {
		renderHeader();
		expect(currentLinks()).toEqual(['Personnel']);
	});
});

describe('breadcrumbs on a touch phone', () => {
	it.each([
		['/org/org-1/whats-new', ["What's new"]],
		['/org/org-1/personnel', ['Test Org', 'Personnel']],
		['/org/org-1/settings/general', ['Test Org', 'Unit settings', 'General']]
	])('keeps only the current page crumb on %s', (path, labels) => {
		pageStore.setPath(path);
		renderHeader();

		const crumbs = [...screen.getByRole('navigation', { name: 'Current section' }).querySelectorAll('li')].filter(
			(crumb) => crumb.textContent?.trim()
		);
		expect(crumbs.map((crumb) => crumb.textContent?.trim())).toEqual(labels);
		expect(crumbs.map((crumb) => !crumb.classList.contains('pointer-coarse:max-sm:hidden'))).toEqual(
			labels.map((_, index) => index === labels.length - 1)
		);
	});
});

describe('phone shell', () => {
	const mainNav = () => screen.getByRole('navigation', { name: 'Main' });
	const tabNames = () => [...mainNav().querySelectorAll('a, button')].map((tab) => tab.textContent?.trim());
	const activeTabs = () => [...mainNav().querySelectorAll('[data-active]')].map((tab) => tab.textContent?.trim());
	const names = (elements: Iterable<Element>) =>
		[...elements].map((element) => element.textContent?.replace(/\s+/g, ' ').trim() ?? '');

	it('shows a tab for each primary lane the member can view, then More', () => {
		usePhone();
		renderHeader();

		expect(tabNames()).toEqual(['Dashboard', 'Calendar', 'Personnel', 'More']);
		expect(activeTabs()).toEqual(['Personnel']);
	});

	it('marks More on a page outside the tabbed lanes', () => {
		usePhone();
		pageStore.setPath('/org/org-1/evals', {}, '/evals');
		renderHeader({ capabilityMap: everyLane });

		expect(activeTabs()).toEqual(['More']);
		expect(screen.queryByRole('link', { name: /^Back to/ })).toBeNull();
	});

	it('titles a record page by the record and links back to its list', () => {
		usePhone();
		pageStore.setPath(
			'/org/org-1/personnel/able/log',
			{ breadcrumbLabel: 'Able, Verify' },
			'/personnel/[personnelSlug]/log'
		);
		renderHeader();

		expect(screen.getByRole('link', { name: 'Back to Personnel' })).toHaveAttribute('href', '/org/org-1/personnel');
		expect(document.querySelector('[data-phone-title]')).toHaveTextContent('Able, Verify');
		expect(activeTabs()).toEqual(['Personnel']);
	});

	it('shows the noun until a streamed record names itself', async () => {
		usePhone();
		const name = Promise.withResolvers<string>();
		pageStore.setPath(
			'/org/org-1/calendar/taskings/t-1',
			{ breadcrumbLabel: name.promise },
			'/calendar/taskings/[taskingId]'
		);
		renderHeader();

		const title = () => document.querySelector('[data-phone-title]');
		expect(title()).toHaveTextContent('Tasking');
		name.resolve('Range detail');
		await name.promise;
		await tick();
		expect(title()).toHaveTextContent('Range detail');
	});

	it('keeps a record name while it reloads, and drops it when the reload settles without one', async () => {
		usePhone();
		const first = Promise.resolve<string | null>('Staff Duty');
		const load = new SvelteMap([['label', first]]);
		pageStore.setPath(
			'/org/org-1/calendar/rosters/r-1',
			{
				get breadcrumbLabel() {
					return load.get('label');
				}
			},
			'/calendar/rosters/[typeId]'
		);
		renderHeader();

		const title = () => document.querySelector('[data-phone-title]');
		await first;
		await tick();
		expect(title()).toHaveTextContent('Staff Duty');

		const reload = Promise.withResolvers<string | null>();
		load.set('label', reload.promise);
		await tick();
		expect(title()).toHaveTextContent('Staff Duty');

		reload.resolve(null);
		await reload.promise;
		await tick();
		expect(title()).toHaveTextContent('DA 6');
	});

	it('leaves Help focus to the More tab, not the hidden header button', () => {
		usePhone();
		renderHeader({ onHelp: vi.fn() });

		const triggers = [...document.querySelectorAll('[data-help-trigger]')].map((element) =>
			element.textContent?.trim()
		);
		expect(triggers).toEqual(['More']);
	});

	it('offers in More and the tabs every entry the sidebar offers', async () => {
		vi.mocked(fetch).mockImplementation(twoUnits);
		const props = {
			userRole: 'owner' as const,
			capabilityMap: everyLane,
			account: {
				email: 'dana@example.test',
				hasTwoFactor: false,
				profile: { status: 'loaded' as const, profile: { rank: 'SFC', firstName: 'Dana', lastName: 'Whitaker' } }
			},
			onWhatsNew: vi.fn(),
			onFeedback: vi.fn(),
			onHelp: vi.fn()
		};
		renderHeader(props);
		const sidebarEntries = names(document.querySelectorAll('[data-slot="sidebar"] a'));
		await fireEvent.click(screen.getByRole('button', { name: 'Switch unit' }));
		await screen.findByRole('menuitem', { name: /Second Org/ });
		sidebarEntries.push(...names(screen.getAllByRole('menuitem')));
		await fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
		await fireEvent.click(screen.getByRole('button', { name: /account menu$/ }));
		sidebarEntries.push(...names(await screen.findAllByRole('menuitem')));
		// The unit rows carry their initials in the drawer's menu; More lists the same units by name and role.
		const drawer = [...new Set(sidebarEntries)].filter((entry) => !/ Org (owner|member)$/.test(entry));
		cleanup();

		usePhone();
		renderHeader(props);
		expect(document.querySelector('[data-slot="sidebar"]')).toBeNull();
		await fireEvent.click(screen.getByRole('button', { name: 'More' }));
		const sheet = await screen.findByRole('dialog', { name: 'More' });
		await fireEvent.click(screen.getByRole('button', { name: /Switch unit/ }));
		await screen.findByRole('button', { name: /Second Org/ });
		const phoneEntries = [...tabNames(), ...names(sheet.querySelectorAll('a, button'))];

		expect(drawer).toContain('Manage Units');
		expect(phoneEntries).toEqual(expect.arrayContaining(drawer));
		expect(phoneEntries).toEqual(expect.arrayContaining(['Test Org owner', 'Second Org member', 'Help', 'Dark mode']));
		expect(sheet).toHaveTextContent('dana@example.test');
		expect(sheet).toHaveTextContent('Owner · Test Org');
	});
});

describe('tablet rail', () => {
	const sidebar = () => document.querySelector('[data-slot="sidebar"]');
	const toggle = () => fireEvent.click(document.querySelector('[data-slot="sidebar-trigger"]')!);

	it('starts a touch tablet on the rail and keeps its toggles out of the saved choice', async () => {
		useScreen(TOUCH_TABLET_QUERY);
		renderHeader();

		expect(sidebar()).toHaveAttribute('data-state', 'collapsed');
		expect(sidebar()).toHaveAttribute('data-tablet-rail');

		await toggle();
		expect(sidebar()).toHaveAttribute('data-state', 'expanded');
		expect(sidebar()).not.toHaveAttribute('data-tablet-rail');

		await fireEvent.keyDown(window, { key: 'b', ctrlKey: true });
		expect(sidebar()).toHaveAttribute('data-state', 'collapsed');
		expect(document.cookie).not.toContain('sidebar:state');
	});

	it('leaves a mouse window of the same size as it was', async () => {
		useScreen();
		renderHeader();

		expect(sidebar()).toHaveAttribute('data-state', 'expanded');
		await toggle();
		expect(sidebar()).toHaveAttribute('data-state', 'collapsed');
		expect(document.cookie).toContain('sidebar:state=false');
	});
});
