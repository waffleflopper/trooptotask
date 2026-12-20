// The installed app's only offline behavior: a page load that fails shows static/offline.html. Nothing the server
// renders is ever stored, so no personnel data or signed-in page can be read back from the device.
/// <reference lib="webworker" />
import { version } from '$app/env';
import { self } from '$app/service-worker';

const CACHE = `offline-${version}`;
const OFFLINE_PAGE = '/offline.html';

async function install() {
	const cache = await caches.open(CACHE);
	// No cookies go out or come back, and the HTTP cache is skipped so each deploy stores its own page.
	await cache.add(new Request(OFFLINE_PAGE, { cache: 'reload', credentials: 'omit' }));
	// The offline page is all that is cached, so no open tab depends on the old worker.
	await self.skipWaiting();
}

async function activate() {
	const names = await caches.keys();
	await Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name)));
	// The browser sends the page request while the worker starts, so a page load does not wait for it.
	await self.registration.navigationPreload.enable();
}

async function loadPage(event: FetchEvent) {
	try {
		const preloaded: unknown = await event.preloadResponse;
		return preloaded instanceof Response ? preloaded : await fetch(event.request);
	} catch {
		const offline = await caches.match(OFFLINE_PAGE, { cacheName: CACHE });
		return offline ?? Response.error();
	}
}

self.addEventListener('install', (event) => event.waitUntil(install()));
self.addEventListener('activate', (event) => event.waitUntil(activate()));

// Every other request, including form posts, is left to the browser.
self.addEventListener('fetch', (event) => {
	if (event.request.mode !== 'navigate' || event.request.method !== 'GET') return;
	event.respondWith(loadPage(event));
});
