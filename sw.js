/*
 * Platfighters.uy service worker.
 *
 * Kept deliberately small:
 *  - Network first for everything on this origin, so the daily site update is
 *    always what people see while they are online. The cache is a fallback for
 *    flaky or missing connections.
 *  - On install it saves the app shell (every page, its CSS and JS, the app
 *    icons) and the small directory indexes, so the installed app opens and
 *    browses offline even on a first visit. Pages people view (profiles,
 *    events, rankings) are saved as they go.
 *  - When a saved copy exists and the network is very slow, the saved copy is
 *    shown after NETWORK_TIMEOUT_MS and the fresh one replaces it in the cache
 *    for next time.
 *  - Shows push notifications sent by the push Worker (push-worker/).
 *
 * Emergency off switch: set KILL_SWITCH to true and deploy. Every installed
 * copy unregisters itself and clears its caches on its next update check.
 */
'use strict';

const KILL_SWITCH = false;
const CACHE = 'pfuy-runtime-v1';
const MAX_ENTRIES = 400;
const OFFLINE_FALLBACK = '/';
const NETWORK_TIMEOUT_MS = 4000;

// Pages are listed without .html: that is the URL Cloudflare Pages serves.
const SHELL_PAGES = ['/', '/players', '/player', '/events', '/event', '/rankings', '/ranking', '/characters', '/head-to-head'];
// Keep in step with the <script>/<link> tags of the pages above
// (tests/test_service_worker.py checks this).
const SHELL_ASSETS = [
  'css/characters.css', 'css/event.css', 'css/foundation.css', 'css/head-to-head.css',
  'css/historical-rankings.css', 'css/home.css', 'css/mobile.css', 'css/player-compare.css', 'css/profile-characters.css', 'css/profile-notable-wins.css',
  'css/ranking-diagnostic.css', 'css/styles.css', 'css/themes.css', 'css/tiermaker.css',
  'js/app.js', 'js/character-art-data.js', 'js/character-art.js', 'js/characters.js', 'js/common.js', 'js/directory-filters.js', 'js/event-impact.js',
  'js/event.js', 'js/events.js', 'js/head-to-head-export.js', 'js/head-to-head.js', 'js/home.js',
  'js/i18n.js', 'js/load-error.js', 'js/mobile-nav.js', 'js/player-compare.js', 'js/players.js', 'js/pr-badges.js',
  'js/profile-characters.js', 'js/profile-notable-wins.js', 'js/profile-ranking-history.js', 'js/pwa.js', 'js/ranking-diagnostic.js',
  'js/ranking-explorer-engine.js', 'js/ranking-guide-content.js', 'js/ranking-guide.js', 'js/ranking.js',
  'js/rankings-engine.js', 'js/rankings-explorer.js', 'js/rankings.js', 'js/site-data.js',
  'js/site-footer.js', 'js/theme.js', 'js/tiermaker.js', 'js/weighted-leaderboard.js',
  'js/rankings-movement-worker.js', 'js/rankings-diagnostic-worker.js',
  'assets/logo.jpg', 'assets/app/icon-192.png', 'manifest.webmanifest',
];
// Small indexes most pages need. Big per-game datasets are saved when used.
const SHELL_DATA = [
  'data/events-index.json', 'data/profiles/index.json', 'data/profiles/merges.json',
  'data/profiles/lookup.json', 'data/rankings.json', 'data/games.json', 'data/community_socials.json',
];

// Save one URL, skipping redirects (a redirected response can't answer a
// navigation) and anything missing. A page also tries its .html name, which
// is what a local preview server uses.
async function precacheOne(cache, path) {
  const candidates = path === '/' || path.includes('.') ? [path] : [path, path + '.html'];
  for (const candidate of candidates) {
    try {
      const response = await fetch(new Request(candidate, { cache: 'reload' }));
      if (response.ok && !response.redirected) {
        await cache.put(candidate, response);
        return;
      }
    } catch (error) { /* offline during install: runtime caching still works */ }
  }
}

async function precacheShell() {
  const cache = await caches.open(CACHE);
  const paths = [...SHELL_PAGES, ...SHELL_ASSETS, ...SHELL_DATA];
  // A few at a time, so installing doesn't flood a slow phone connection.
  for (let i = 0; i < paths.length; i += 6) {
    await Promise.all(paths.slice(i, i + 6).map((path) => precacheOne(cache, path)));
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (KILL_SWITCH ? Promise.resolve() : precacheShell().catch(() => {}))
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

function isShellUrl(url) {
  const path = new URL(url).pathname.replace(/^\//, '');
  const page = '/' + path.replace(/\.html$/, '').replace(/^index$/, '');
  return SHELL_PAGES.includes(page) || SHELL_ASSETS.includes(path) || SHELL_DATA.includes(path);
}

// Drop the oldest saved pages and data once there are too many, but never the
// app shell saved at install time.
async function trimCache(cache) {
  const keys = (await cache.keys()).filter((request) => !isShellUrl(request.url));
  const extra = keys.length - MAX_ENTRIES;
  for (let i = 0; i < extra; i += 1) {
    await cache.delete(keys[i]);
  }
}

async function cachedCopy(cache, request) {
  const cached = await cache.match(request, { ignoreSearch: request.mode === 'navigate' });
  if (cached) return cached;
  if (request.mode !== 'navigate') return null;
  // The live site redirects /page.html to /page, so a cached copy may sit under either name.
  const url = new URL(request.url);
  const alias = url.pathname.endsWith('.html')
    ? url.pathname.replace(/(index)?\.html$/, '')
    : (url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname + '.html');
  return (await cache.match(url.origin + alias, { ignoreSearch: true })) || null;
}

async function networkFirst(event) {
  const request = event.request;
  const cache = await caches.open(CACHE);
  const network = fetch(request).then((response) => {
    if (response && response.ok && response.type === 'basic') {
      const copy = response.clone();
      event.waitUntil(cache.put(request, copy).then(() => trimCache(cache)).catch(() => {}));
    }
    return response;
  });
  // Keep the fetch alive (and its cache update) even if the saved copy wins.
  event.waitUntil(network.catch(() => {}));

  const saved = cachedCopy(cache, request);
  let timer;
  const slow = new Promise((resolve) => {
    timer = setTimeout(async () => resolve(await saved), NETWORK_TIMEOUT_MS);
  });
  try {
    // Fresh wins unless it takes longer than NETWORK_TIMEOUT_MS and a saved copy exists.
    const response = await Promise.race([network, slow.then((copy) => copy || network)]);
    clearTimeout(timer);
    return response;
  } catch (error) {
    clearTimeout(timer);
    const copy = await saved;
    if (copy) return copy;
    if (request.mode === 'navigate') {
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
