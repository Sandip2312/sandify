'use strict';

const CACHE_NAME = 'sandify-shell-v7-0-3';
const STATIC_ASSET_PREFIXES = ['/icons/', '/assets/'];
const PUBLIC_SHELL_ASSETS = [
  '/',
  '/index.html',
  '/styles.css',
  '/security.js',
  '/offline-db.js',
  '/player-controller.js',
  '/app.js',
  '/ai-assistant.js',
  '/sandify-ecosystem.js',
  '/manifest.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/favicon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PUBLIC_SHELL_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

function isForbiddenToCache(request, url) {
  if (request.method !== 'GET') return true;
  if (
    request.headers.has('Authorization') ||
    request.headers.has('X-Admin-Token') ||
    request.headers.has('X-User-Token')
  ) {
    return true;
  }
  if (url.origin !== self.location.origin) return true;
  const p = url.pathname.toLowerCase();
  if (
    p.includes('/ops-portal') ||
    p.includes('/admin') ||
    p.startsWith('/api/') ||
    p.includes('login') ||
    p.includes('auth') ||
    p.includes('otp') ||
    p.includes('guest') ||
    p.includes('user') ||
    p.endsWith('.apk')
  ) {
    return true;
  }
  return false;
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (isForbiddenToCache(event.request, url)) return;

  // Phase 7 Performance: Cache-First for immutable icons & static image assets
  if (STATIC_ASSET_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((response) => {
          if (response && response.status === 200 && response.type === 'basic') {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
          }
          return response;
        });
      })
    );
    return;
  }

  // Network-First with cache: 'no-store' guarantees EVERY code/UI update auto-updates
  // immediately on all already-installed APKs with ZERO reinstall!
  event.respondWith(
    fetch(event.request, { cache: 'no-store' })
      .then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return response;
      })
      .catch(() =>
        caches.match(event.request, { ignoreSearch: true }).then((c) => c || caches.match('/index.html'))
      )
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification && event.notification.data && event.notification.data.target) || 'home';
  const destUrl = '/?notif=' + encodeURIComponent(String(target));
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientsList) => {
      for (const client of clientsList) {
        if (client.url && client.url.startsWith(self.location.origin) && 'focus' in client) {
          client.postMessage({ type: 'SANDIFY_NOTIF_CLICK', target: String(target) });
          return client.focus();
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(destUrl);
      return undefined;
    })
  );
});
