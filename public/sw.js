/* ============================================================================
 * Sandify v3 Service Worker (sw.js)
 *  - Registered ONLY on HTTPS
 *  - Caches public app shell so app opens smoothly in Airplane Mode / Offline
 *  - NEVER caches Admin Portal, auth/login/OTP/user endpoints, POST requests,
 *    API responses, Authorization headers, or audio streams (stored in IndexedDB).
 * ============================================================================ */
'use strict';

const CACHE_NAME = 'sandify-shell-v3';
const PUBLIC_SHELL_ASSETS = [
  '/',
  '/index.html',
  '/styles.css',
  '/security.js',
  '/offline-db.js',
  '/app.js',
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

  // Network-first for HTML/JS/CSS with offline cache fallback so updates arrive quickly
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return response;
      })
      .catch(() => caches.match(event.request).then((c) => c || caches.match('/index.html')))
  );
});
