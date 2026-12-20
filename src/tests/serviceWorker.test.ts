import { beforeEach, describe, expect, it, vi } from 'vitest';

type Listener = (event: object) => void;

const worker = vi.hoisted(() => {
	const listeners = new Map<string, Listener>();
	return {
		listeners,
		self: {
			addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
			skipWaiting: vi.fn(async () => {}),
			registration: { navigationPreload: { enable: vi.fn(async () => {}) } }
		}
	};
});

vi.mock('$app/env', () => ({ version: 'new' }));
vi.mock('$app/service-worker', () => ({ self: worker.self }));

const stores = new Map<string, Map<string, Response>>();
const network = vi.fn<(request: { url: string }) => Promise<Response>>();

vi.stubGlobal('fetch', network);
// Node's Request rejects the root-relative URL a worker resolves against its own origin.
vi.stubGlobal(
	'Request',
	class {
		constructor(
			readonly url: string,
			readonly init: RequestInit
		) {}
	}
);
vi.stubGlobal('caches', {
	open: async (name: string) => {
		const store = stores.get(name) ?? new Map<string, Response>();
		stores.set(name, store);
		return {
			add: async (request: { url: string; init: RequestInit }) => {
				expect(request.init).toEqual({ cache: 'reload', credentials: 'omit' });
				store.set(request.url, new Response('offline page'));
			}
		};
	},
	match: async (url: string, { cacheName }: { cacheName: string }) => stores.get(cacheName)?.get(url)?.clone(),
	keys: async () => [...stores.keys()],
	delete: async (name: string) => stores.delete(name)
});

await import('../service-worker');

async function dispatch(type: string, event: object = {}) {
	let pending: Promise<unknown> | undefined;
	worker.listeners.get(type)!({ ...event, waitUntil: (work: Promise<unknown>) => (pending = work) });
	await pending;
}

function load(path: string, { mode = 'navigate', method = 'GET', preload = undefined as Response | undefined } = {}) {
	let answer: Promise<Response> | undefined;
	worker.listeners.get('fetch')!({
		request: { url: `https://app.test${path}`, mode, method },
		preloadResponse: Promise.resolve(preload),
		respondWith: (response: Promise<Response>) => (answer = response)
	});
	return answer;
}

const stored = () => [...stores].map(([name, store]) => [name, [...store.keys()]]);

describe('service worker', () => {
	beforeEach(async () => {
		stores.clear();
		network.mockReset();
		await dispatch('install');
	});

	it('stores only the offline page, without cookies', () => {
		expect(stored()).toEqual([['offline-new', ['/offline.html']]]);
	});

	it.each([
		['an API read', '/org/a/api/personnel', { mode: 'cors' }],
		['page data', '/org/a/personnel/__data.json', { mode: 'cors' }],
		['a build asset', '/_app/immutable/app.js', { mode: 'no-cors' }],
		['a form action', '/org/a/calendar?/setStatus', { mode: 'cors', method: 'POST' }],
		['a native form post', '/auth/logout', { method: 'POST' }]
	])('leaves %s to the browser', (_, path, options) => {
		expect(load(path, options)).toBeUndefined();
	});

	it('answers a page load from the network and stores none of it', async () => {
		network.mockResolvedValue(new Response('roster'));

		expect(await (await load('/org/a/personnel'))!.text()).toBe('roster');
		expect(await (await load('/org/a/personnel', { preload: new Response('preloaded') }))!.text()).toBe('preloaded');
		expect(network).toHaveBeenCalledTimes(1);
		expect(stored()).toEqual([['offline-new', ['/offline.html']]]);
	});

	it('shows the offline page when a page load fails', async () => {
		network.mockRejectedValue(new TypeError('Failed to fetch'));

		expect(await (await load('/org/a/personnel'))!.text()).toBe('offline page');
	});

	it('removes the caches of earlier deploys when it takes over', async () => {
		stores.set('offline-old', new Map());

		await dispatch('activate');

		expect(stored()).toEqual([['offline-new', ['/offline.html']]]);
	});
});
