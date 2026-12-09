/*
 * Platfighters.uy service worker.
 *
 * Kept deliberately small:
 *  - Network first for everything on this origin, so the daily site update is
 *    always what people see while they are online. The cache is only a
 *    fallback for flaky or missing connections.
 *  - Shows push notifications sent by the push Worker (push-worker/).
 *
 * Emergency off switch: set KILL_SWITCH to true and deploy. Every installed
 * copy unregisters itself and clears its caches on its next update check.
 */
'use strict';

const KILL_SWITCH = false;
const CACHE = 'pfuy-runtime-v1';
const MAX_ENTRIES = 250;
const OFFLINE_FALLBACK = '/';

self.addEventListener('install', (event) => {
  event.waitUntil(
    (KILL_SWITCH
      ? Promise.resolve()
      : caches.open(CACHE).then((cache) => cache.add(OFFLINE_FALLBACK)).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => KILL_SWITCH || (key.startsWith('pfuy-') && key !== CACHE))
      .map((key) => caches.delete(key)));
    if (KILL_SWITCH) {
      await self.registration.unregister();
      return;
    }
    await self.clients.claim();
  })());
});

async function trimCache(cache) {
  const keys = await cache.keys();
  const extra = keys.length - MAX_ENTRIES;
  for (let i = 0; i < extra; i += 1) {
    await cache.delete(keys[i]);
  }
}

async function networkFirst(event) {
  const request = event.request;
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response && response.ok && response.type === 'basic') {
      const copy = response.clone();
      event.waitUntil(cache.put(request, copy).then(() => trimCache(cache)).catch(() => {}));
    }
    return response;
  } catch (error) {
    const cached = await cache.match(request, { ignoreSearch: request.mode === 'navigate' });
    if (cached) return cached;
    if (request.mode === 'navigate') {
      // The live site redirects /page.html to /page, so a cached copy may sit under either name.
      const url = new URL(request.url);
      const alias = url.pathname.endsWith('.html')
        ? url.pathname.replace(/(index)?\.html$/, '')
        : (url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname + '.html');
      const aliased = await cache.match(url.origin + alias, { ignoreSearch: true });
      if (aliased) return aliased;
      const fallback = await cache.match(OFFLINE_FALLBACK);
      if (fallback) return fallback;
    }
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  if (KILL_SWITCH) return;
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/sw.js') return;
  event.respondWith(networkFirst(event));
});

// ---------------------------------------------------------------- Push

function readPayload(event) {
  if (!event.data) return {};
  try {
    return event.data.json();
  } catch (error) {
    return { body: event.data.text() };
  }
}

self.addEventListener('push', (event) => {
  const data = readPayload(event);
  const title = data.title || 'Platfighters.uy';
  const options = {
    body: data.body || '',
    icon: data.icon || '/assets/app/icon-192.png',
    badge: '/assets/app/badge-96.png',
    tag: data.tag || undefined,
    renotify: Boolean(data.tag),
    data: { url: data.url || '/' },
  };
  if (data.image) options.image = data.image;
  // Every push must show a notification (Safari revokes permission otherwise).
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin);
  if (target.origin !== self.location.origin) return;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).origin === target.origin && 'focus' in client) {
        await client.focus();
        if ('navigate' in client) return client.navigate(target.href);
        return undefined;
      }
    }
    return self.clients.openWindow(target.href);
  })());
});

// If the browser rotates the subscription, tell the push Worker about it.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil((async () => {
    let config = {};
    try {
      const res = await fetch('/push-config.json', { cache: 'no-store' });
      if (res.ok) config = await res.json();
    } catch (error) { /* offline */ }
    if (!config.apiUrl || !config.vapidPublicKey) return;
    const sub = event.newSubscription || await self.registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(config.vapidPublicKey),
    });
    await fetch(config.apiUrl.replace(/\/$/, '') + '/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subscription: sub.toJSON(),
        oldEndpoint: event.oldSubscription ? event.oldSubscription.endpoint : undefined,
      }),
    });
  })());
});

function urlBase64ToUint8Array(value) {
  const padding = '='.repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
