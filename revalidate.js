'use strict';

// GitHub Pages lets browsers reuse files for ten minutes. Revalidate even
// within that window. An unchanged file can still be served with a 304.
const base = new URL(self.registration.scope);

self.addEventListener('activate', event => {
    event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', event => {
    const request = event.request;
    if (request.method !== 'GET' || request.cache === 'no-store' ||
        request.cache === 'only-if-cached' || request.headers.has('range')) return;

    const url = new URL(request.url);
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return;
    const path = url.pathname.slice(base.pathname.length);
    if (path && path !== 'index.html' && !/\.(js|css|jpg)$/.test(path)) return;

    // Don't store a second copy, intercept external APIs or clear user settings.
    // Only reuse a stale response when the network itself is unreachable.
    event.respondWith(
        fetch(request, {cache: 'no-cache'}).catch(() => fetch(request, {cache: 'force-cache'}))
    );
});
