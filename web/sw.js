// Service Worker: macht CoachD auf dem iPad komplett offline nutzbar.
// Bei jeder neuen Version CACHE erhöhen und neue Dateien in FILES eintragen.

const CACHE = 'coachd-1.5.1';

const FILES = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './css/editor.css',
  './css/library.css',
  './css/plan.css',
  './css/pdf.css',
  './js/main.js',
  './js/pages.js',
  './js/save-file.js',
  './js/branding.js',
  './js/branding-form.js',
  './js/theme.js',
  './js/library-page.js',
  './js/tags-page.js',
  './js/tag-tools.js',
  './js/taxonomy.js',
  './js/doc-session.js',
  './js/exchange.js',
  './js/license.js',
  './js/backup.js',
  './js/auto-backup.js',
  './js/ed25519.js',
  './js/coachthem.js',
  './js/coachthem-import.js',
  './js/ui.js',
  './js/icons.js',
  './js/platform.js',
  './js/store.js',
  './js/version.js',
  './js/drill/background.js',
  './js/drill/editor.js',
  './js/drill/geometry.js',
  './js/drill/ink.js',
  './js/drill/model.js',
  './js/drill/render.js',
  './js/drill/targets.js',
  './js/drill/rink.js',
  './js/plan/editor.js',
  './js/plan/model.js',
  './js/plan/plans-page.js',
  './js/plan/add-dialog.js',
  './js/pdf/export.js',
  './js/pdf/layout.js',
  './js/pdf/arrange.js',
  './js/pdf/reader.js',
  './js/pdf/svg-to-pdf.js',
  './js/pdf/writer.js',
  './assets/fonts/InterVariable.woff2',
  './assets/logo/coachd-logo.svg',
  './assets/logo/coachd-icon.svg',
  './assets/logo/coachd-logo.png',
  './assets/icons/apple-touch-icon.png',
  './assets/icons/favicon-32.png',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/icon-maskable-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

// Erst aus dem Speicher (schnell, offline), im Hintergrund aktualisieren.
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  // Sperrliste immer frisch aus dem Netz (nie aus dem Speicher)
  if (new URL(request.url).pathname.endsWith('/sperrliste.json')) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(request, { ignoreSearch: true })
      ?? (request.mode === 'navigate' ? await cache.match('./index.html') : undefined);

    const network = fetch(request)
      .then((response) => {
        if (response.ok) cache.put(request, response.clone());
        return response;
      })
      .catch(() => undefined);

    if (cached) {
      event.waitUntil(network);
      return cached;
    }
    return (await network) ?? new Response('Offline', { status: 503, statusText: 'Offline' });
  })());
});
